import SYSTEM_PROMPT from '$lib/assets/generation-system-prompt.txt?raw';
import { generateObject } from 'ai';
import { load as cheerio } from 'cheerio';
import { devices, type BrowserContextOptions, type Page } from 'playwright';
import TurndownService from 'turndown';
import { Err, Ok, type Result } from 'ts-results-es';
import z from 'zod';

import { createMistral } from '@ai-sdk/mistral';

import { withBrowserPage, type BrowserPriority } from './browser';
import { countDistinctProductLinks } from './page-links';
import { reportGenerationUsage } from './usage-stats';

import ENV from '$lib/server/env';
import { parseUrl } from '$lib/util/url';
import { isRateLimitError } from '../util/ai-error';
import { isPublicUrl } from '../util/public-address';
import { DomainError } from '../util/service';

const modelHost = createMistral({ apiKey: ENV.MISTRAL_AI_KEY });

const CandidateSchema = z.object({
	valid: z.boolean(),
	name: z.string().optional(),
	imageUrl: z.string().optional().nullish(),
	price: z.number().optional().nullish(),
	priceCurrency: z.string().length(3).toUpperCase().optional().nullish(),
	url: z.url().optional().nullish(),
});

export type ItemCandidate = z.infer<typeof CandidateSchema>;

const NewCandidateSchema = CandidateSchema.extend({ type: z.literal('new') });

const ReferenceCandidateSchema = CandidateSchema.omit({ valid: true }).extend({
	type: z.literal('reference'),
	ref: z.number().int().min(0),
});

const SyncCandidateSchema = z.discriminatedUnion('type', [
	NewCandidateSchema,
	ReferenceCandidateSchema,
]);

export type SyncCandidate = z.infer<typeof SyncCandidateSchema>;

export interface ExistingItemRef {
	name: string;
	url?: string | null;
	price?: number | null;
	priceCurrency?: string | null;
}

interface RenderOptions {
	maxScrolls?: number;
	priority?: BrowserPriority;
}

const pageContext: BrowserContextOptions = {
	locale: 'en-US',
	timezoneId: 'America/New_York',
	extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
	...devices['iPhone 15 Pro Max'],
};

interface DistillOptions {
	stripRelativeLinks?: boolean;
}

const LOAD_MORE_TEXT = /load more|show more|see more|view more|show all|see all|load all/i;
const STABLE_SCROLLS_REQUIRED = 2;

async function clickLoadMore(page: Page) {
	const button = page
		.locator('button, [role="button"]')
		.filter({ hasText: LOAD_MORE_TEXT })
		.first();

	try {
		if (!(await button.isVisible())) return;
		await button.click({ timeout: 5000 });
		await page.waitForLoadState('networkidle', { timeout: 10000 });
	} catch (err) {}
}

async function scrollToBottom(page: Page, maxScrolls: number) {
	let lastHeight = await page.evaluate(() => document.body.scrollHeight);
	let stableScrolls = 0;

	for (let i = 0; i < maxScrolls; i++) {
		await clickLoadMore(page);
		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

		try {
			await page.waitForLoadState('networkidle', { timeout: 10000 });
		} catch (err) {}
		await page.waitForTimeout(1000);

		const newHeight = await page.evaluate(() => document.body.scrollHeight);
		if (newHeight === lastHeight) {
			if (++stableScrolls >= STABLE_SCROLLS_REQUIRED) break;
		} else {
			stableScrolls = 0;
			lastHeight = newHeight;
		}
	}
}

async function renderUrl(url: string, { maxScrolls, priority }: RenderOptions = {}) {
	try {
		return await withBrowserPage(
			async (page) => {
				const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
				if (!res) {
					console.warn(`Could not goto "${url}"`);
					return;
				} else if (res.status() !== 200) {
					console.warn(`Invalid status while rendering "${url}" (${res.status()})`);
					console.warn('Response Headers:');
					console.warn(res.headers());
					return;
				}

				if (maxScrolls) await scrollToBottom(page, maxScrolls);
				return await page.content();
			},
			{ priority, context: pageContext },
		);
	} catch (err) {
		console.warn(err);
	}
}

const turndownService = new TurndownService({
	headingStyle: 'atx',
	codeBlockStyle: 'fenced',
	hr: '---',
	bulletListMarker: '-',
});

function distillPage(
	html: string,
	baseUrl: string,
	{ stripRelativeLinks = true }: DistillOptions = {},
) {
	const $ = cheerio(html);

	const pageTitle = $('title').text().trim();
	const meta: Record<string, string> = { title: pageTitle };

	$('meta').each((_, el) => {
		const $el = $(el);
		const property = $el.attr('name') || $el.attr('property');
		const content = $el.attr('content');

		if (
			property &&
			content &&
			(property.startsWith('og:') || property.startsWith('twitter:'))
		) {
			meta[property] = content;
		}
	});

	$('script, style, noscript, iframe, svg, canvas, form, link, meta, button').remove();
	$('nav, footer, header, aside').remove();
	$('[role="navigation"], [role="banner"], [role="contentinfo"]').remove();
	$('.nav, #navFooter, .menu, .footer, .header').remove();
	$('.cookie-banner, .ads, .ad').remove();
	$('.reviews, #reviews, .customerReviews, #customerReviews').remove();

	$('img').each((_, el) => {
		const img = $(el);

		const src = img.attr('src');
		const alt = img.attr('alt');

		if (src && alt) {
			const absoluteSrc = parseUrl(src, { base: baseUrl })?.href;
			if (absoluteSrc) {
				img.attr('src', absoluteSrc);
				return;
			}
		}

		img.remove();
	});

	$('a').each((_, el) => {
		const link = $(el);
		const text = link.text();
		const href = link.attr('href');

		if (text && href) {
			if (href.startsWith('https')) return;
			if (stripRelativeLinks) return void link.remove();

			const absoluteHref = parseUrl(href, { base: baseUrl })?.href;
			if (absoluteHref) {
				link.attr('href', absoluteHref);
				return;
			}
		}

		link.remove();
	});

	let contentHolder = $('main');
	if (contentHolder.length === 0) contentHolder = $('article');
	if (contentHolder.length === 0) contentHolder = $('body');

	const contentHtml = contentHolder.html();
	if (!contentHtml) return;

	const markdownContent = turndownService.turndown(contentHtml);

	return `
--- METADATA ---
${Object.entries(meta)
	.map(([k, v]) => `- ${k}: ${v}`)
	.join('\n')}

--- PAGE ---
${markdownContent.replace(/\n{2,}/g, '\n').trim()}`;
}

const distillUrl = async (
	url: string,
	renderOptions?: RenderOptions,
	distillOptions?: DistillOptions,
): Promise<Result<string, DomainError>> => {
	const parsedUrl = parseUrl(url);
	if (!parsedUrl) return Err(DomainError.of('Invalid URL'));
	if (!(await isPublicUrl(parsedUrl))) return Err(DomainError.of('This address cannot be read'));

	const html = await renderUrl(parsedUrl.href, renderOptions);
	if (!html) return Err(DomainError.of('Cannot render page'));

	const distilled = distillPage(html, parsedUrl.origin, distillOptions);
	if (!distilled) return Err(DomainError.of('Cannot read page'));

	return Ok(distilled);
};

export const generateItemCandidate = async (
	url: string,
	priority: BrowserPriority = 'interactive',
): Promise<Result<z.infer<typeof CandidateSchema>, DomainError>> => {
	const pageResult = await distillUrl(url, { priority });
	if (pageResult.isErr()) return pageResult;

	const page = pageResult.value;

	try {
		const { object: candidate, usage } = await generateObject({
			model: modelHost(ENV.GENERATION_MODEL),
			schema: CandidateSchema,
			maxRetries: 3,
			messages: [
				{
					role: 'system',
					content: `${SYSTEM_PROMPT}\n\nYou are to extract only the single best candidate.`,
				},
				{ role: 'user', content: `URL: ${url}` },
				{ role: 'user', content: page },
			],
		});

		reportGenerationUsage(url, usage);

		if (!candidate?.valid) return Err(DomainError.of('No product found'));
		return Ok(candidate);
	} catch (err) {
		console.warn(err);

		if (isRateLimitError(err)) {
			return Err(DomainError.of('Generation temporarily disabled'));
		}

		return Err(DomainError.of('Generation failed'));
	}
};

const CHUNK_THRESHOLD = 60_000;
const CHUNK_SIZE = 50_000;
const CHUNK_OVERLAP = 2_000;

function chunkPage(page: string) {
	if (page.length <= CHUNK_THRESHOLD) return [page];

	const chunks: string[] = [];
	let start = 0;

	while (start < page.length) {
		let end = Math.min(start + CHUNK_SIZE, page.length);
		if (end < page.length) {
			const breakAt = page.lastIndexOf('\n', end);
			if (breakAt > start) end = breakAt;
		}

		chunks.push(page.slice(start, end));
		if (end >= page.length) break;
		start = Math.max(end - CHUNK_OVERLAP, start + 1);
	}

	return chunks;
}

export const generateItemCandidates = async (
	url: string,
	existing: ExistingItemRef[] = [],
): Promise<Result<SyncCandidate[], DomainError>> => {
	const pageResult = await distillUrl(
		url,
		{ maxScrolls: 20, priority: 'background' },
		{ stripRelativeLinks: false },
	);
	if (pageResult.isErr()) return pageResult;

	const refsBlock = existing.length
		? `--- EXISTING ITEMS (REF-N) ---\n${existing
				.map(
					(v, i) =>
						`- REF-${i}: name=${JSON.stringify(v.name)}${v.url ? `, url=${v.url}` : ''}${v.price != null ? `, price=${v.price}${v.priceCurrency ? ` ${v.priceCurrency}` : ''}` : ''}`,
				)
				.join('\n')}`
		: '';

	const page = pageResult.value;
	const productCount = countDistinctProductLinks(page);
	if (productCount) {
		console.log(`Generation on ${url}: page links to ${productCount} distinct products`);
	}

	const chunks = chunkPage(page);
	const candidates: SyncCandidate[] = [];
	let inputTokens = 0;
	let outputTokens = 0;
	let totalTokens = 0;

	try {
		for (const [chunkIndex, chunk] of chunks.entries()) {
			const {
				object: { result },
				usage,
				finishReason,
			} = await generateObject({
				model: modelHost(ENV.GENERATION_MODEL),
				schema: z.object({ result: z.array(SyncCandidateSchema) }),
				maxRetries: 3,
				messages: [
					{
						role: 'system',
						content: `${SYSTEM_PROMPT}

You are to extract all the candidates you can find (while following the guidelines for each). If EXISTING ITEMS are provided, match page products to their REF-N and output reference candidates for them; only output "new" candidates for products not in that list. Place all of the valid candidates into the result array.${
						productCount
							? `

The page links to ${productCount} distinct products. Output exactly one candidate per distinct product URL: products with similar names but different URLs are distinct candidates, and a missing price does not make a product invalid.`
							: ''
					}`,
					},
					{ role: 'user', content: `URL: ${url}` },
					...(refsBlock ? [{ role: 'user', content: refsBlock } as const] : []),
					{ role: 'user', content: chunk },
				],
			});

			inputTokens += usage.inputTokens ?? 0;
			outputTokens += usage.outputTokens ?? 0;
			totalTokens += usage.totalTokens ?? 0;
			candidates.push(...result);

			const refs = result.filter((v) => v.type === 'reference').length;
			console.log(
				`Generation chunk ${chunkIndex + 1}/${chunks.length} (${chunk.length} chars): ${result.length} candidates (${refs} references), finish=${finishReason}` +
					(finishReason === 'length' ? ' - output truncated!' : ''),
			);
		}

		reportGenerationUsage(url, { inputTokens, outputTokens, totalTokens });

		const valid = candidates.filter((v) => v.type === 'reference' || v.valid);
		if (valid.length < candidates.length) {
			console.log(
				`Generation on ${url}: dropped ${candidates.length - valid.length}/${candidates.length} invalid candidates`,
			);
		}

		return Ok(valid);
	} catch (err) {
		console.warn(err);

		if (isRateLimitError(err)) {
			return Err(DomainError.of('Generation temporarily disabled'));
		}

		return Err(DomainError.of('Generation failed'));
	}
};
