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

	const hue = $derived(
		[...user.id].reduce((sum, char) => sum + char.charCodeAt(0) * 37, 0) % 360,
	);
</script>

<span
	class="grid shrink-0 place-items-center rounded-full border-2 font-bold {className}"
	style="background-color: hsl({hue} 70% 55% / 0.22); border-color: hsl({hue} 65% 50%);"
>
	{initials}
</span>
