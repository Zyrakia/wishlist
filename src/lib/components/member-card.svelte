<script lang="ts">
	import type { Wishlist } from '$lib/schemas/wishlist';
	import { clock } from '$lib/runes/clock.svelte';
	import { useHasJs } from '$lib/runes/has-js.svelte';
	import { seen } from '$lib/runes/seen-ids.svelte';
	import { formatRelative } from '$lib/util/date';
	import { ArrowRightIcon, FlameIcon } from '@lucide/svelte';
	import ms from 'ms';
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import UserAvatar from '$lib/components/user-avatar.svelte';
	import WishlistSummary from '$lib/components/wishlist-summary.svelte';

	type MemberList = Wishlist & { id: string; activityAt: Date };

	let {
		user,
		lists,
		hasMore = false,
		tag,
		actions,
	}: {
		user: { id: string; name: string };
		lists: MemberList[];
		hasMore?: boolean;
		tag?: Snippet<[]>;
		actions?: Snippet<[]>;
	} = $props();

	const freshWindowMs = ms('1d');
	const hasJs = useHasJs();

	const isFresh = (list: MemberList) =>
		clock.now.getTime() - list.activityAt.getTime() <= freshWindowMs &&
		!seen.hasSeen(list.id, list.activityAt.getTime());
</script>

<div class="flex flex-col gap-3 rounded border border-border-strong bg-surface p-4 shadow">
	<div class="flex items-center gap-3">
		<UserAvatar {user} />

		<p class="min-w-0 truncate text-xl font-bold">{user.name}</p>

		{@render tag?.()}

		<a
			href="/users/{user.id}"
			class="ms-auto flex shrink-0 items-center gap-2 font-light italic hover:text-accent"
		>
			Profile
			<ArrowRightIcon size={16} />
		</a>
	</div>

	<div class="flex flex-col gap-2">
		{#each lists as wishlist (wishlist.id)}
			<WishlistSummary {wishlist} flat>
				{#snippet pill()}
					{#if hasJs() && isFresh(wishlist)}
						<span
							in:fade={{ duration: 150 }}
							class="flex items-center gap-1.5 rounded-full bg-success/15 px-2.5 py-1 text-xs"
						>
							<FlameIcon size={12} class="text-danger" />
							{formatRelative(wishlist.activityAt, clock.now)}
						</span>
					{/if}
				{/snippet}
			</WishlistSummary>
		{:else}
			<p class="font-light text-text-muted italic">No wishlists yet</p>
		{/each}

		{#if hasMore}
			<a
				href="/users/{user.id}"
				title="See all of {user.name}'s lists"
				class="mx-3 -mt-3.5 flex items-center justify-center gap-1 rounded-b border border-t-0 border-border bg-surface px-3 pt-3 pb-1.5 text-xs text-text-muted transition-colors hover:border-primary hover:text-accent"
			>
				More lists
				<ArrowRightIcon size={12} />
			</a>
		{/if}
	</div>

	{#if actions}
		<div class="mt-auto flex justify-end">
			{@render actions()}
		</div>
	{/if}
</div>
