import { parseUrl, urlProductId } from '$lib/util/url';

// ASIN-style product ids (e.g. amazon /dp/B0CVNHQ5X7), as opposed to generic
// page segments like "signin" or "prime" that urlProductId also returns.
const ASIN_LIKE_ID = /^[A-Z0-9]{10}$/i;

export const countDistinctProductLinks = (page: string) => {
	const counts = new Map<string, number>();
	const linkRe = /(?<!!)\]\((https?:\/\/[^)\s]+)\)/g;

	let match: RegExpExecArray | null;
	while ((match = linkRe.exec(page))) {
		const url = parseUrl(match[1]);
		if (!url) continue;

		const id = urlProductId(url);
		if (!id || !ASIN_LIKE_ID.test(id)) continue;

		const key = `${url.host}/${id}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}

	let total = 0;
	for (const n of counts.values()) {
		if (n >= 2) total++;
	}

	return total;
};
