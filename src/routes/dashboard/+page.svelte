<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { env } from '#lib/env';

	interface SystemMetrics {
		cpu_usage?: number;
		memory_usage?: number;
		uptime?: string;
		status?: string;
		[key: string]: unknown;
	}

	let metrics = $state<SystemMetrics | null>(null);
	let statusMessage = $state('');
	let isTriggering = $state(false);
	let eventSource: EventSource | null = null;

	onMount(() => {
		eventSource = new EventSource(`${env.API_BASE_URL}/api/v1/stream/metrics`);

		eventSource.onmessage = (event: MessageEvent<string>) => {
			try {
				metrics = JSON.parse(event.data) as SystemMetrics;
			} catch (err) {
				console.error('Failed to parse SSE payload:', err);
			}
		};

		eventSource.onerror = () => {
			statusMessage = 'Koneksi stream terputus, mencoba menghubungkan ulang...';
		};
	});

	onDestroy(() => {
		eventSource?.close();
	});

	async function triggerChaos(target: string, action: string) {
		isTriggering = true;
		statusMessage = '';

		try {
			const response = await fetch(`${env.API_BASE_URL}/api/v1/chaos/trigger`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({ target, action })
			});

			if (!response.ok) {
				throw new Error(`HTTP ${response.status}: ${response.statusText}`);
			}

			const result = (await response.json()) as { message?: string };
			statusMessage = result.message || 'Chaos berhasil diinjeksikan.';
		} catch (err) {
			statusMessage = `Gagal mengirim perintah chaos: ${err instanceof Error ? err.message : 'Unknown error'}`;
		} finally {
			isTriggering = false;
		}
	}
</script>

<!-- Pastikan seluruh state & fungsi di atas dipakai di markup komponen Anda -->
<div class="space-y-4">
	{#if statusMessage}
		<p class="text-sm text-amber-400">{statusMessage}</p>
	{/if}

	{#if metrics}
		<pre class="text-xs">{JSON.stringify(metrics, null, 2)}</pre>
	{:else}
		<p class="text-sm opacity-70">Menunggu stream metrik dari backend...</p>
	{/if}

	<button
		type="button"
		disabled={isTriggering}
		onclick={() => triggerChaos('nomad-node', 'restart')}
		class="rounded bg-red-600 px-4 py-2 text-white disabled:opacity-50"
	>
		{isTriggering ? 'Mengirim...' : 'Inject Chaos'}
	</button>
</div>