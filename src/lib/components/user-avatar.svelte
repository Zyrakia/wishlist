<script lang="ts">
	let {
		user,
		class: className = 'size-10 text-sm',
	}: { user: { id: string; name: string }; class?: string } = $props();

	const initials = $derived(
		user.name
			.split(/\s+/)
			.map((part) => part[0])
			.join('')
			.slice(0, 2)
			.toUpperCase(),
	);
</script>

<span
	class="grid shrink-0 place-items-center rounded-full border-1 border-border-strong bg-muted font-bold {className} shadow shadow-muted"
>
	{initials}
</span>
