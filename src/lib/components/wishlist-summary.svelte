<script lang="ts">
	import type { Wishlist } from '$lib/schemas/wishlist';
	import { GiftIcon } from '@lucide/svelte';
	import type { Snippet } from 'svelte';

	let {
		wishlist,
		flat = false,
		pill,
		footer,
	}: { wishlist: Wishlist; flat?: boolean; pill?: Snippet<[]>; footer?: Snippet<[]> } = $props();
</script>

<a
	href="/lists/{wishlist.slug}"
	class={[
		'button relative flex w-full max-w-full flex-col rounded border p-0 transition-all duration-150 hover:border-primary',
		flat
			? 'border-border bg-surface'
			: 'border-border-strong bg-surface shadow hover:-translate-y-0.5 hover:shadow-md',
	]}
>
	<div class={['flex h-full flex-col', flat ? 'gap-1 px-3 py-2.5' : 'gap-2 p-3']}>
		<div class="flex flex-1 items-center gap-1.5">
			<GiftIcon class="shrink-0 text-success" size={flat ? 18 : 24} />
			<p class="text-base font-semibold wrap-anywhere">{wishlist.name}</p>

			{#if pill}
				<div class="ms-auto shrink-0">
					{@render pill()}
				</div>
			{/if}
		</div>

		{#if wishlist.description}
			<p class={['truncate font-light', flat ? 'text-sm text-text-muted' : 'mt-1']}>
				{wishlist.description}
			</p>
		{:else if footer}
			<p class="font-light text-text-muted italic">No description...</p>
		{/if}

		{#if footer}
			<div class="mt-auto">
				{@render footer()}
			</div>
		{/if}
	</div>
</a>
