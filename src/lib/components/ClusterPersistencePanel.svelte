<script lang="ts">
	import { onMount } from 'svelte';
	import { env } from '#lib/env';

	type Note = {
		id: number;
		title: string;
		content: string;
		servedByIp: string;
		createdAt: string;
	};

	let { isDark, backendConnected }: { isDark: boolean; backendConnected: boolean } = $props();
	let title = $state('');
	let content = $state('');
	let notes = $state<Note[]>([]);
	let message = $state('');
	let isLoading = $state(false);
	let isSaving = $state(false);
	let isDeleting = $state(false);
	let canUseApi = $derived(backendConnected && !isSaving && !isLoading && !isDeleting);

	async function readResponse(
		response: Response
	): Promise<{ data?: Note[] | Note; error?: string }> {
		const payload = (await response.json().catch(() => ({}))) as {
			data?: Note[] | Note;
			error?: string;
		};
		if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
		return payload;
	}

	async function loadNotes() {
		if (!backendConnected) {
			message = 'Standalone Mode: hubungkan kembali API untuk memuat data PostgreSQL.';
			return;
		}
		isLoading = true;
		message = '';
		try {
			const payload = await readResponse(await fetch(`${env.API_BASE_URL}/api/v1/notes`));
			notes = Array.isArray(payload.data) ? payload.data : [];
		} catch (error) {
			message =
				error instanceof Error
					? error.message
					: 'Data belum dapat dimuat selama transisi failover.';
		} finally {
			isLoading = false;
		}
	}

	async function saveNote() {
		if (!title.trim() || !content.trim()) {
			message = 'Judul dan isi catatan wajib diisi.';
			return;
		}
		if (!backendConnected) {
			message = 'Standalone Mode: penyimpanan PostgreSQL tidak tersedia.';
			return;
		}
		isSaving = true;
		message = '';
		try {
			const payload = await readResponse(
				await fetch(`${env.API_BASE_URL}/api/v1/notes`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ title: title.trim(), content: content.trim() })
				})
			);
			if (payload.data && !Array.isArray(payload.data))
				notes = [payload.data, ...notes].slice(0, 25);
			title = '';
			content = '';
			message = 'Catatan tersimpan. Muat ulang setelah failover untuk memverifikasi persistensi.';
		} catch (error) {
			message =
				error instanceof Error ? error.message : 'Penyimpanan gagal saat failover berlangsung.';
		} finally {
			isSaving = false;
		}
	}

	function fillRandomNote() {
		const token = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
		const now = new Date();
		title = `Failover Test #${token}`;
		content = `Uji persistensi Patroni (${now.toLocaleTimeString()} | ${now.toISOString()})`;
	}

	async function resetNotes() {
		if (!backendConnected) {
			message = 'Standalone Mode: penghapusan PostgreSQL tidak tersedia.';
			return;
		}
		if (!window.confirm('Hapus seluruh catatan di PostgreSQL?')) return;
		isDeleting = true;
		message = '';
		try {
			const response = await fetch(`${env.API_BASE_URL}/api/v1/notes`, { method: 'DELETE' });
			if (!response.ok) {
				const payload = (await response.json().catch(() => ({}))) as { error?: string };
				if (response.status === 503) {
					throw new Error(
						payload.error ?? 'PostgreSQL sementara tidak tersedia (503) saat failover.'
					);
				}
				if (response.status === 404 || response.status === 405) {
					throw new Error(
						payload.error ?? `Endpoint reset catatan belum tersedia (${response.status}).`
					);
				}
				throw new Error(payload.error ?? `Request failed (${response.status})`);
			}
			notes = [];
			message = 'Seluruh catatan berhasil dihapus.';
		} catch (error) {
			message =
				error instanceof Error
					? error.message
					: 'Penghapusan catatan gagal saat transisi failover.';
		} finally {
			isDeleting = false;
		}
	}

	onMount(() => {
		if (backendConnected) void loadNotes();
	});
</script>

<section
	class={`rounded-2xl border p-5 shadow-xl ${isDark ? 'border-zinc-800 bg-zinc-900/90' : 'border-slate-200 bg-white'}`}
	aria-labelledby="persistence-heading"
>
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2
				id="persistence-heading"
				class={`font-mono text-sm font-bold tracking-wide uppercase ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}
			>
				Cluster Persistence Verification
			</h2>
			<p class={`mt-1 text-xs ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
				Simpan data sebelum chaos, lalu muat ulang dan tulis lagi setelah Patroni failover.
			</p>
		</div>
		<span
			class={`rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold ${backendConnected ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'}`}
			>{backendConnected ? 'API CONNECTED' : 'STANDALONE MODE'}</span
		>
	</div>

	{#if !backendConnected || message}
		<div
			class={`mt-4 rounded-lg border px-3 py-2 text-xs ${backendConnected ? (isDark ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-800') : isDark ? 'border-zinc-700 bg-zinc-950 text-zinc-300' : 'border-slate-300 bg-slate-50 text-slate-700'}`}
		>
			{message || 'Standalone Mode aktif. Tidak ada request database yang dijalankan.'}
		</div>
	{/if}

	<div class="mt-4 grid gap-3 md:grid-cols-2">
		<label class="text-xs font-medium"
			><span class={isDark ? 'text-zinc-300' : 'text-slate-700'}>Judul</span><input
				bind:value={title}
				maxlength="120"
				class={`mt-1 w-full rounded-lg border px-3 py-2 ${isDark ? 'border-zinc-700 bg-zinc-950 text-zinc-100' : 'border-slate-300 bg-white text-slate-900'}`}
			/></label
		>
		<label class="text-xs font-medium"
			><span class={isDark ? 'text-zinc-300' : 'text-slate-700'}>Isi</span><input
				bind:value={content}
				maxlength="1000"
				class={`mt-1 w-full rounded-lg border px-3 py-2 ${isDark ? 'border-zinc-700 bg-zinc-950 text-zinc-100' : 'border-slate-300 bg-white text-slate-900'}`}
			/></label
		>
	</div>
	<div class="mt-3 flex flex-wrap gap-2">
		<button
			onclick={saveNote}
			disabled={!canUseApi}
			class="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
			>{isSaving ? 'Menyimpan…' : 'Simpan ke PostgreSQL'}</button
		>
		<button
			onclick={fillRandomNote}
			disabled={isSaving}
			class={`rounded-lg border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'border-zinc-700 text-zinc-200 hover:bg-zinc-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'}`}
			>Isi Acak</button
		>
		<button
			onclick={loadNotes}
			disabled={!canUseApi}
			class={`rounded-lg border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'border-zinc-700 text-zinc-200' : 'border-slate-300 text-slate-700'}`}
			>{isLoading ? 'Memuat…' : 'Muat Ulang Data'}</button
		>
		<button
			onclick={resetNotes}
			disabled={!canUseApi || notes.length === 0}
			class={`rounded-lg border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10' : 'border-rose-300 text-rose-700 hover:bg-rose-50'}`}
			>{isDeleting ? 'Menghapus…' : 'Reset Semua'}</button
		>
	</div>

	<div class="mt-5 space-y-2">
		{#if notes.length === 0}
			<p class={`text-xs italic ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}>
				Belum ada catatan yang dimuat.
			</p>
		{:else}
			{#each notes as note (note.id)}
				<article
					class={`rounded-lg border p-3 ${isDark ? 'border-zinc-800 bg-zinc-950/60' : 'border-slate-200 bg-slate-50'}`}
				>
					<div class="flex flex-wrap items-center justify-between gap-2">
						<strong class={isDark ? 'text-zinc-100' : 'text-slate-900'}>{note.title}</strong><span
							class="rounded-full bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] text-sky-500"
							>DB Node IP: {note.servedByIp}</span
						>
					</div>
					<p class={`mt-1 text-xs ${isDark ? 'text-zinc-300' : 'text-slate-700'}`}>
						{note.content}
					</p>
					<time
						class={`mt-2 block font-mono text-[10px] ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
						>{new Date(note.createdAt).toLocaleString()}</time
					>
				</article>
			{/each}
		{/if}
	</div>
</section>
