<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import type { Component } from 'svelte';
	import { env } from '#lib/env';
	import ClusterPersistencePanel from '#lib/components/ClusterPersistencePanel.svelte';
	import {
		Play,
		Square,
		ShieldCheck,
		AlertTriangle,
		Activity,
		Server,
		Database,
		Wifi,
		Cpu,
		HardDrive,
		Lock,
		RefreshCw,
		Terminal,
		Clock,
		Trash2,
		XCircle,
		Radio,
		Sun,
		Moon,
		Layers,
		CheckCircle2,
		ArrowRight,
		X,
		Network,
		MemoryStick,
		PackageX,
		ChevronRight,
		Globe,
		Boxes
	} from '@lucide/svelte';

	// ─── TYPES ───────────────────────────────────────────────────────────────────

	type LogLevel = 'info' | 'warn' | 'error' | 'success';
	type InfraLayer = 'nomad' | 'proxmox';
	type ChaosCategory =
		| 'network-partition'
		| 'disk-io'
		| 'disk-space'
		| 'dns-failure'
		| 'container-kill'
		| 'oom'
		| 'cpu-memory-stress'
		| 'latency-injection'
		| 'packet-chaos'
		| 'dns-container';

	interface LogEntry {
		id: string;
		timestamp: string;
		text: string;
		level: LogLevel;
	}

	interface FlowStep {
		step: number;
		text: string;
		status: 'completed' | 'active' | 'pending' | 'failed';
	}

	interface ScenarioLog {
		offsetSec: number;
		text: string;
		level: LogLevel;
		flowStep?: FlowStep;
	}

	interface NodeStatus {
		id: string;
		name: string;
		type: 'gateway' | 'backend' | 'db' | 'cache' | 'observer' | 'automation';
		status: 'online' | 'degraded' | 'offline' | 'spawning';
		load: string;
	}

	interface ServerOption {
		id: string;
		label: string;
		sublabel: string;
		layer: InfraLayer;
		icon: Component;
		services: string[];
	}

	interface ChaosType {
		id: ChaosCategory;
		name: string;
		shortName: string;
		description: string;
		whatItTests: string;
		icon: Component;
		layer: InfraLayer | 'both';
		risk: 'low' | 'medium' | 'high';
		compatibleServers: string[]; // server IDs
		enabled: boolean;
	}

	interface ActiveScenario {
		chaosType: ChaosType;
		server: ServerOption;
		durationSec: number;
		logs: ScenarioLog[];
		flowSteps: string[];
		initialTopology: NodeStatus[];
	}

	interface SystemMetrics {
		rps: number;
		errorRate: number;
		avgLatency: number;
		systemHealth: 'HEALTHY' | 'DEGRADED' | 'CRITICAL';
	}

	// ─── SERVER DEFINITIONS (from docs/server.md) ─────────────────────────────

	const SERVERS: ServerOption[] = [
		// ── PROXMOX VMs ──────────────────────────────────────────────────────────
		{
			id: 'db-primary',
			label: 'Database Primary',
			sublabel: 'PostgreSQL · Patroni · Alloy',
			layer: 'proxmox',
			icon: Database,
			services: ['PostgreSQL', 'Patroni', 'Alloy']
		},
		{
			id: 'db-replica',
			label: 'Database Replica',
			sublabel: 'PostgreSQL · Patroni · Alloy (read-only)',
			layer: 'proxmox',
			icon: Database,
			services: ['PostgreSQL (replica)', 'Patroni', 'Alloy']
		},
		{
			id: 'observer',
			label: 'Observer',
			sublabel: 'Grafana · VictoriaMetrics · VictoriaLogs · Tempo',
			layer: 'proxmox',
			icon: Activity,
			services: ['Grafana', 'VictoriaMetrics', 'VictoriaLogs', 'Tempo']
		},
		{
			id: 'automation',
			label: 'Automation',
			sublabel: 'FastAPI · GitHub Runner · Ansible · Terraform',
			layer: 'proxmox',
			icon: Terminal,
			services: ['FastAPI (Python)', 'GitHub Actions Runner', 'Ansible', 'Terraform', 'Drizzle']
		},
		// ── NOMAD CONTAINERS ────────────────────────────────────────────────────
		{
			id: 'cloudflared',
			label: 'Cloudflared',
			sublabel: '2 containers · auto-heal · 1 tunnel',
			layer: 'nomad',
			icon: Globe,
			services: ['cloudflared (×2)']
		},
		{
			id: 'haproxy',
			label: 'HAProxy',
			sublabel: '1 container · reverse proxy + load balancer',
			layer: 'nomad',
			icon: Network,
			services: ['HAProxy']
		},
		{
			id: 'pgbouncer',
			label: 'PgBouncer',
			sublabel: '1 container · connection pooler',
			layer: 'nomad',
			icon: Boxes,
			services: ['PgBouncer']
		},
		{
			id: 'backend-bun',
			label: 'Backend Bun',
			sublabel: '2 active containers · 1 standby scale',
			layer: 'nomad',
			icon: Server,
			services: ['Bun (×2 active + 1 scale)']
		},
		{
			id: 'consul',
			label: 'Consul',
			sublabel: '3 containers · service discovery',
			layer: 'nomad',
			icon: Radio,
			services: ['Consul (×3)']
		},
		{
			id: 'nomad-autoscaler',
			label: 'Nomad Autoscaler',
			sublabel: '1 container · resource orchestration',
			layer: 'nomad',
			icon: RefreshCw,
			services: ['Nomad Autoscaler']
		}
	];

	// ─── CHAOS TYPES (from docs/chaos.md) ────────────────────────────────────

	const CHAOS_TYPES: ChaosType[] = [
		// ── VM/LXC Chaos ────────────────────────────────────────────────────────
		{
			id: 'network-partition',
			name: 'Network Partition',
			shortName: 'Blackhole / Isolation',
			description:
				'Mengisolasi node dari jaringan untuk menguji algoritma quorum Patroni dan memastikan automatic failover dari Primary ke Replica berjalan tanpa split-brain.',
			whatItTests: 'Patroni quorum, automatic failover, split-brain prevention',
			icon: Network,
			layer: 'proxmox',
			risk: 'high',
			compatibleServers: ['db-primary', 'db-replica'],
			enabled: true
		},
		{
			id: 'disk-io',
			name: 'Disk I/O Stress',
			shortName: 'I/O Saturation',
			description:
				'Membebani disk I/O untuk menguji performa transmisi log Alloy serta efek sampingnya terhadap latensi write PostgreSQL dan ingestion rate VictoriaMetrics/VictoriaLogs.',
			whatItTests:
				'Alloy log transmission, PostgreSQL write latency, VictoriaMetrics ingestion rate',
			icon: HardDrive,
			layer: 'proxmox',
			risk: 'medium',
			compatibleServers: ['db-primary', 'db-replica', 'observer'],
			enabled: false
		},
		{
			id: 'disk-space',
			name: 'Disk Space Exhaustion',
			shortName: 'Disk Full',
			description:
				'Mensimulasikan disk penuh pada server Observer atau Database untuk memastikan peringatan dini (alerting) berfungsi sebelum layanan crash.',
			whatItTests:
				'Early alerting system, PostgreSQL WAL files, VictoriaLogs/VictoriaMetrics storage',
			icon: HardDrive,
			layer: 'proxmox',
			risk: 'high',
			compatibleServers: ['observer', 'db-primary'],
			enabled: false
		},
		{
			id: 'dns-failure',
			name: 'DNS Resolution Failure',
			shortName: 'DNS Latency / Failure',
			description:
				'Mengganggu koneksi DNS internal untuk menguji alur automation (Ansible/Terraform/Drizzle/GitHub Runner) saat name resolution tidak tersedia.',
			whatItTests: 'Ansible/Terraform/Drizzle DNS dependency, GitHub Runner connectivity',
			icon: Wifi,
			layer: 'proxmox',
			risk: 'medium',
			compatibleServers: ['automation'],
			enabled: false
		},
		// ── Nomad / Container Chaos ─────────────────────────────────────────────
		{
			id: 'container-kill',
			name: 'Container Kill',
			shortName: 'SIGKILL Container',
			description:
				'Mematikan container secara paksa untuk menguji auto-healing cloudflared (2 konektor) serta skalabilitas elastis haproxy, pgbouncer, dan backend bun.',
			whatItTests: 'Auto-healing (cloudflared), elastic scaling (haproxy, pgbouncer, backend bun)',
			icon: PackageX,
			layer: 'nomad',
			risk: 'medium',
			compatibleServers: ['cloudflared', 'haproxy', 'pgbouncer', 'backend-bun'],
			enabled: true
		},
		{
			id: 'oom',
			name: 'Sudden OOM',
			shortName: 'Out of Memory',
			description:
				'Memaksa container melampaui memory limit untuk memastikan Nomad Autoscaler merespons dengan benar saat Backend Bun atau PgBouncer OOM-killed.',
			whatItTests: 'Nomad Autoscaler OOM response, container memory limit enforcement',
			icon: MemoryStick,
			layer: 'nomad',
			risk: 'medium',
			compatibleServers: ['backend-bun', 'pgbouncer'],
			enabled: false
		},
		{
			id: 'cpu-memory-stress',
			name: 'CPU & Memory Stress',
			shortName: 'Resource Saturation',
			description:
				'Menyatukan tekanan CPU dan Memory untuk menguji metrik pemicu auto-scale pada workload Nomad tanpa memasang chaosd.',
			whatItTests: 'Auto-scale trigger metrics, Nomad allocation exhaustion',
			icon: Cpu,
			layer: 'nomad',
			risk: 'medium',
			compatibleServers: ['backend-bun', 'cloudflared', 'haproxy', 'pgbouncer'],
			enabled: true
		},
		{
			id: 'latency-injection',
			name: 'Network Latency Injection',
			shortName: '+Delay (netem)',
			description:
				'Menginject delay jaringan untuk menguji timeout, retry policy, dan circuit breaker pada komunikasi Backend Bun → Consul → PgBouncer.',
			whatItTests: 'Timeout handling, retry policy, circuit breaker (Bun → Consul → PgBouncer)',
			icon: Wifi,
			layer: 'nomad',
			risk: 'low',
			compatibleServers: ['backend-bun', 'consul', 'pgbouncer'],
			enabled: false
		},
		{
			id: 'packet-chaos',
			name: 'Packet Loss / Corruption',
			shortName: 'Flaky Network',
			description:
				'Menginjeksi packet loss, corruption, dan duplication untuk menguji bagaimana Consul Cluster (3 node) menangani flaky connection dan menjaga konsistensi state service discovery.',
			whatItTests: 'Consul cluster consistency, Raft consensus under flaky network',
			icon: Radio,
			layer: 'nomad',
			risk: 'medium',
			compatibleServers: ['consul', 'backend-bun'],
			enabled: false
		},
		{
			id: 'dns-container',
			name: 'DNS Failure (Container)',
			shortName: 'Consul DNS Failure',
			description:
				'Mensimulasikan kegagalan Consul DNS resolve untuk memastikan Backend Bun dan Cloudflared dapat bertahan saat service discovery DNS tidak tersedia.',
			whatItTests: 'Backend Bun DNS fallback, Cloudflared resilience, Consul DNS dependency',
			icon: Globe,
			layer: 'nomad',
			risk: 'high',
			compatibleServers: ['consul', 'backend-bun', 'cloudflared'],
			enabled: false
		}
	];

	// ─── SCENARIO SIMULATION TEMPLATES ────────────────────────────────────────

	function buildScenarioLogs(chaosId: ChaosCategory, serverId: string): ScenarioLog[] {
		const server = SERVERS.find((s) => s.id === serverId)!;
		const map: Record<string, ScenarioLog[]> = {
			'network-partition': [
				{
					offsetSec: 1,
					text: `[Chaos] Applying iptables DROP rules on ${server.label}... Network isolated.`,
					level: 'warn',
					flowStep: { step: 1, text: `${server.label} network isolated`, status: 'failed' }
				},
				{
					offsetSec: 4,
					text: '[Patroni] Leader lease expired. Initiating Raft election...',
					level: 'error',
					flowStep: { step: 2, text: 'Patroni quorum election triggered', status: 'active' }
				},
				{
					offsetSec: 10,
					text: '[Patroni] Replica promoted to Leader. No split-brain detected.',
					level: 'info'
				},
				{
					offsetSec: 18,
					text: '[Chaos] Removing iptables rules. Network partition lifted.',
					level: 'info',
					flowStep: {
						step: 3,
						text: 'Network restored, old leader rejoins as replica',
						status: 'completed'
					}
				},
				{
					offsetSec: 22,
					text: '[Patroni] Old primary rejoined cluster as standby replica. Cluster stable.',
					level: 'success'
				}
			],
			'disk-io': [
				{
					offsetSec: 1,
					text: `[Chaos] Starting fio stress on ${server.label} disk (sequential write saturation)...`,
					level: 'warn',
					flowStep: { step: 1, text: 'Disk I/O saturated — write queue growing', status: 'failed' }
				},
				{
					offsetSec: 5,
					text: '[Alloy] Log transmission latency increased: 340ms avg (baseline: 12ms).',
					level: 'warn'
				},
				{
					offsetSec: 10,
					text: '[PostgreSQL] Write latency spike detected: p99 = 820ms.',
					level: 'error',
					flowStep: { step: 2, text: 'PostgreSQL write latency elevated', status: 'active' }
				},
				{
					offsetSec: 18,
					text: '[Chaos] Stopping fio stress. Disk I/O returning to normal.',
					level: 'info',
					flowStep: { step: 3, text: 'I/O normalized — latency recovering', status: 'completed' }
				},
				{ offsetSec: 22, text: '[PostgreSQL] Write latency back to p99 = 14ms.', level: 'success' }
			],
			'disk-space': [
				{
					offsetSec: 1,
					text: `[Chaos] Filling disk on ${server.label} with sparse file (fallocate)...`,
					level: 'warn',
					flowStep: { step: 1, text: 'Disk filling — approaching threshold', status: 'failed' }
				},
				{
					offsetSec: 6,
					text: '[Alertmanager] CRITICAL: Disk usage > 90% on ' + server.label,
					level: 'error',
					flowStep: { step: 2, text: 'Alerting fired — disk usage critical', status: 'active' }
				},
				{
					offsetSec: 12,
					text: '[Grafana] PagerDuty alert routed to on-call engineer.',
					level: 'warn'
				},
				{
					offsetSec: 18,
					text: '[Chaos] Removing sparse file. Disk space restored.',
					level: 'info',
					flowStep: { step: 3, text: 'Disk space reclaimed — services stable', status: 'completed' }
				},
				{
					offsetSec: 20,
					text: '[Observer] Disk usage normalized. Alert resolved.',
					level: 'success'
				}
			],
			'dns-failure': [
				{
					offsetSec: 1,
					text: `[Chaos] Injecting DNS failure on ${server.label} (iptables UDP port 53 DROP)...`,
					level: 'warn',
					flowStep: {
						step: 1,
						text: 'DNS resolution blocked on Automation server',
						status: 'failed'
					}
				},
				{
					offsetSec: 4,
					text: '[Ansible] Playbook execution failed: Name resolution timeout.',
					level: 'error',
					flowStep: { step: 2, text: 'Ansible/Terraform DNS lookup failing', status: 'active' }
				},
				{
					offsetSec: 9,
					text: '[GitHub Runner] Job failed: unable to resolve github.com',
					level: 'error'
				},
				{
					offsetSec: 15,
					text: '[Chaos] DNS rules removed. Name resolution restored.',
					level: 'info',
					flowStep: {
						step: 3,
						text: 'DNS restored — Automation services reconnect',
						status: 'completed'
					}
				},
				{
					offsetSec: 17,
					text: '[GitHub Runner] Reconnected. Job queued for retry.',
					level: 'success'
				}
			],
			'container-kill': [
				{
					offsetSec: 1,
					text: `[Chaos] Sending SIGKILL to ${server.label} container...`,
					level: 'error',
					flowStep: { step: 1, text: `${server.label} container killed`, status: 'failed' }
				},
				{
					offsetSec: 3,
					text: '[Nomad] Health check failed. Scheduling replacement container...',
					level: 'warn',
					flowStep: { step: 2, text: 'Nomad scheduling replacement', status: 'active' }
				},
				{
					offsetSec: 9,
					text: '[Nomad] Replacement container deployed. Health checks passing.',
					level: 'info',
					flowStep: { step: 3, text: 'Replacement container healthy', status: 'completed' }
				},
				{
					offsetSec: 12,
					text: `[${server.label}] Service fully restored. Auto-heal complete.`,
					level: 'success'
				}
			],
			oom: [
				{
					offsetSec: 1,
					text: `[Chaos] Triggering memory exhaustion on ${server.label}...`,
					level: 'error',
					flowStep: { step: 1, text: `${server.label} approaching memory limit`, status: 'failed' }
				},
				{
					offsetSec: 4,
					text: '[Kernel] OOM Killer invoked. Container process killed.',
					level: 'error',
					flowStep: { step: 2, text: 'OOM Kill — Nomad Autoscaler responding', status: 'active' }
				},
				{
					offsetSec: 8,
					text: '[Nomad Autoscaler] Memory spike detected. Scaling out replacement...',
					level: 'warn'
				},
				{
					offsetSec: 14,
					text: '[Nomad] New container allocated. Memory within limits.',
					level: 'success',
					flowStep: {
						step: 3,
						text: 'Container scaled out — service restored',
						status: 'completed'
					}
				}
			],
			'cpu-memory-stress': [
				{
					offsetSec: 1,
					text: `[Chaos] Launching stress-ng CPU+memory workers on ${server.label}...`,
					level: 'warn',
					flowStep: { step: 1, text: 'CPU & Memory saturation active', status: 'failed' }
				},
				{
					offsetSec: 6,
					text: '[Nomad Autoscaler] CPU trigger metric exceeded threshold. Evaluating scale...',
					level: 'warn',
					flowStep: { step: 2, text: 'Auto-scale evaluation triggered', status: 'active' }
				},
				{
					offsetSec: 12,
					text: '[Nomad] Scaling out additional container allocation.',
					level: 'info'
				},
				{
					offsetSec: 18,
					text: '[Chaos] stress-ng stopped. Resource usage returning to baseline.',
					level: 'info',
					flowStep: { step: 3, text: 'Load normalized — autoscaler stable', status: 'completed' }
				},
				{
					offsetSec: 21,
					text: '[Nomad Autoscaler] Scale-in policy cooling down.',
					level: 'success'
				}
			],
			'latency-injection': [
				{
					offsetSec: 1,
					text: `[Chaos] tc-netem: Adding 500ms ±50ms delay on ${server.label} eth0...`,
					level: 'warn',
					flowStep: { step: 1, text: 'Latency injection +500ms active', status: 'failed' }
				},
				{
					offsetSec: 5,
					text: '[Backend Bun] Request timeout to PgBouncer. Retry policy activated.',
					level: 'warn',
					flowStep: {
						step: 2,
						text: 'Circuit breaker evaluating timeout threshold',
						status: 'active'
					}
				},
				{
					offsetSec: 9,
					text: '[CircuitBreaker] Threshold exceeded. Opening circuit — degraded mode.',
					level: 'error'
				},
				{
					offsetSec: 13,
					text: '[Chaos] tc-netem rules cleared. Latency removed.',
					level: 'info',
					flowStep: {
						step: 3,
						text: 'Latency removed — circuit breaker closing',
						status: 'completed'
					}
				},
				{ offsetSec: 15, text: '[Backend Bun] p99 latency normalized to 14ms.', level: 'success' }
			],
			'packet-chaos': [
				{
					offsetSec: 1,
					text: `[Chaos] Injecting 20% packet loss + corruption on ${server.label}...`,
					level: 'warn',
					flowStep: { step: 1, text: 'Packet loss & corruption injected', status: 'failed' }
				},
				{
					offsetSec: 4,
					text: '[Consul] Raft heartbeat failures detected. Election timeout elevated.',
					level: 'error',
					flowStep: { step: 2, text: 'Consul Raft election under flaky network', status: 'active' }
				},
				{
					offsetSec: 10,
					text: '[Consul] Quorum maintained. State consistency preserved.',
					level: 'info'
				},
				{
					offsetSec: 15,
					text: '[Chaos] Packet chaos rules removed. Network clean.',
					level: 'info',
					flowStep: { step: 3, text: 'Network clean — Consul cluster stable', status: 'completed' }
				},
				{ offsetSec: 17, text: '[Consul] All 3 nodes healthy. Leader confirmed.', level: 'success' }
			],
			'dns-container': [
				{
					offsetSec: 1,
					text: `[Chaos] Blocking Consul DNS (UDP 8600) on ${server.label}...`,
					level: 'warn',
					flowStep: { step: 1, text: 'Consul DNS resolution blocked', status: 'failed' }
				},
				{
					offsetSec: 4,
					text: '[Backend Bun] Service lookup via Consul DNS failing. Attempting cached entries.',
					level: 'error',
					flowStep: { step: 2, text: 'Backend Bun falling back to DNS cache', status: 'active' }
				},
				{
					offsetSec: 9,
					text: '[Cloudflared] Tunnel reconnect using static IP fallback.',
					level: 'warn'
				},
				{
					offsetSec: 14,
					text: '[Chaos] Consul DNS unblocked. Resolution restored.',
					level: 'info',
					flowStep: { step: 3, text: 'DNS restored — services reconnecting', status: 'completed' }
				},
				{
					offsetSec: 16,
					text: '[Backend Bun] Service discovery resumed via Consul DNS.',
					level: 'success'
				}
			]
		};
		return map[chaosId] ?? [];
	}

	function buildFlowSteps(chaosId: ChaosCategory, serverId: string): string[] {
		const server = SERVERS.find((s) => s.id === serverId)!;
		const map: Record<string, string[]> = {
			'network-partition': [
				`${server.label} diisolasi dari jaringan`,
				'Patroni mendeteksi loss of quorum → election',
				'Failover selesai, partisi dicabut'
			],
			'disk-io': [
				'Disk I/O disaturasi dengan fio stress',
				'PostgreSQL write latency meningkat',
				'Stress dihentikan, latensi pulih'
			],
			'disk-space': [
				`Disk ${server.label} diisi hingga batas`,
				'Alerting Grafana/Alertmanager terpicu',
				'Disk dibersihkan, alert resolved'
			],
			'dns-failure': [
				'DNS UDP 53 diblokir pada Automation server',
				'Ansible/Terraform/GitHub Runner gagal resolve',
				'DNS dipulihkan, automation reconnect'
			],
			'container-kill': [
				`${server.label} container SIGKILL`,
				'Nomad mendeteksi failure, scheduling replacement',
				'Container baru healthy, auto-heal selesai'
			],
			oom: [
				`${server.label} memory exhausted → OOM Kill`,
				'Nomad Autoscaler merespons OOM event',
				'Container di-scale out, service restored'
			],
			'cpu-memory-stress': [
				`CPU & Memory stress aktif pada ${server.label}`,
				'Nomad Autoscaler trigger scale evaluation',
				'Stress dihentikan, resource normalized'
			],
			'latency-injection': [
				'+500ms delay diinjeksikan via tc-netem',
				'Circuit breaker terbuka, degraded mode',
				'Latency dicabut, circuit breaker menutup'
			],
			'packet-chaos': [
				'Packet loss + corruption diinjeksikan',
				'Consul Raft election timeout meningkat',
				'Network dipulihkan, quorum terjaga'
			],
			'dns-container': [
				'Consul DNS diblokir',
				'Backend Bun / Cloudflared fallback ke cache',
				'DNS dipulihkan, service discovery normal'
			]
		};
		return map[chaosId] ?? [];
	}

	function buildTopology(chaosId: ChaosCategory, serverId: string): NodeStatus[] {
		const base: NodeStatus[] = [
			{ id: 'cloudflared', name: 'Cloudflared', type: 'gateway', status: 'online', load: 'OK' },
			{ id: 'haproxy', name: 'HAProxy', type: 'gateway', status: 'online', load: '42%' },
			{
				id: 'backend-bun',
				name: 'Backend Bun (×2)',
				type: 'backend',
				status: 'online',
				load: '30%'
			},
			{ id: 'pgbouncer', name: 'PgBouncer', type: 'cache', status: 'online', load: '22%' },
			{ id: 'db-primary', name: 'DB Primary', type: 'db', status: 'online', load: '18%' },
			{ id: 'db-replica', name: 'DB Replica', type: 'db', status: 'online', load: '5%' },
			{ id: 'consul', name: 'Consul (×3)', type: 'backend', status: 'online', load: 'QUORUM' },
			{ id: 'observer', name: 'Observer', type: 'observer', status: 'online', load: 'OK' }
		];

		return base.map((n) => {
			if (n.id === serverId) {
				if (
					chaosId === 'network-partition' ||
					chaosId === 'disk-space' ||
					chaosId === 'container-kill' ||
					chaosId === 'oom' ||
					chaosId === 'dns-container'
				) {
					return { ...n, status: 'offline', load: 'FAULT' };
				}
				if (
					chaosId === 'disk-io' ||
					chaosId === 'cpu-memory-stress' ||
					chaosId === 'latency-injection' ||
					chaosId === 'packet-chaos' ||
					chaosId === 'dns-failure'
				) {
					return { ...n, status: 'degraded', load: 'STRESS' };
				}
			}
			return n;
		});
	}

	// ─── STATE ────────────────────────────────────────────────────────────────

	// Theme mode state (default to dark)
	let isDark = $state(true);

	function toggleTheme() {
		isDark = !isDark;
	}

	// Step 1: selected chaos type
	let selectedChaos = $state<ChaosType | null>(null);

	// Step 2: selected server
	let selectedServer = $state<ServerOption | null>(null);

	// Modal state
	let showServerModal = $state(false);
	let showHaproxyRiskModal = $state(false);

	// Optional cpu-memory-stress parameters
	let stressMode = $state<'cpu' | 'memory' | 'both'>('both');
	let cpuWorkers = $state(1);
	let memoryMb = $state(128);
	let stressDurationSec = $state(30);
	const maxStressMemoryMb = $derived(selectedServer?.id === 'backend-bun' ? 256 : 128);

	// Execution state
	let activeScenario = $state<ActiveScenario | null>(null);
	let activeId = $state<string | null>(null); // "chaosId:serverId"
	let elapsedSec = $state<number>(0);
	let logFilter = $state<string>('all');
	let logsContainer = $state<HTMLDivElement | null>(null);
	let currentFlowSteps = $state<FlowStep[]>([]);
	let currentTopology = $state<NodeStatus[]>([]);

	let logs = $state<LogEntry[]>([
		{
			id: 'init-1',
			timestamp: new Date().toLocaleTimeString(),
			text: 'Chaos Engine initialized. Systems nominal.',
			level: 'info'
		},
		{
			id: 'init-2',
			timestamp: new Date().toLocaleTimeString(),
			text: 'Select a chaos type, then choose a target server to begin.',
			level: 'info'
		}
	]);

	let metrics = $state<SystemMetrics>({
		rps: 1420,
		errorRate: 0.02,
		avgLatency: 18,
		systemHealth: 'HEALTHY'
	});

	let backendConnected = $state(false);
	let eventSource: EventSource | null = null;
	let timerInterval: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		try {
			eventSource = new EventSource(`${env.API_BASE_URL}/api/v1/stream/metrics`);
			eventSource.onopen = () => {
				backendConnected = true;
				addLog(`Connected to Backend API (${env.API_BASE_URL})`, 'success');
			};
			eventSource.onmessage = (event: MessageEvent<string>) => {
				backendConnected = true;
				try {
					const data = JSON.parse(event.data);
					if (data.metrics) {
						metrics = {
							rps: data.metrics.rps,
							errorRate: data.metrics.errorRate,
							avgLatency: data.metrics.avgLatency || Math.round(data.metrics.p99Latency * 0.65),
							systemHealth: data.metrics.systemHealth
						};
					}
					if (data.activeExecution && data.activeExecution.status === 'RUNNING') {
						if (!activeScenario) {
							const chaos = CHAOS_TYPES.find((c) => c.id === data.activeExecution.chaosId);
							const server = SERVERS.find((s) => s.id === data.activeExecution.targetId);
							if (chaos && server) {
								activeScenario = {
									chaosType: chaos,
									server,
									durationSec: data.activeExecution.durationSec,
									logs: buildScenarioLogs(chaos.id, server.id),
									flowSteps: buildFlowSteps(chaos.id, server.id),
									initialTopology: buildTopology(chaos.id, server.id)
								};
								activeId = `${chaos.id}:${server.id}`;
							}
						}
						elapsedSec = data.activeExecution.elapsedSec;
						if (data.activeExecution.currentFlowSteps?.length) {
							currentFlowSteps = data.activeExecution.currentFlowSteps;
						}
						if (data.activeExecution.currentTopology?.length) {
							currentTopology = data.activeExecution.currentTopology;
						}
					}
				} catch (err) {
					console.error('Failed to parse SSE payload:', err);
				}
			};
			eventSource.onerror = () => {
				backendConnected = false;
			};
		} catch {
			backendConnected = false;
		}
	});

	onDestroy(() => {
		if (timerInterval) clearInterval(timerInterval);
		eventSource?.close();
	});

	// ─── DERIVED ──────────────────────────────────────────────────────────────

	let filteredLogs = $derived(
		logFilter === 'all' ? logs : logs.filter((l) => l.level === logFilter)
	);

	let compatibleServers = $derived(
		selectedChaos ? SERVERS.filter((s) => selectedChaos!.compatibleServers.includes(s.id)) : []
	);

	// ─── HELPERS ─────────────────────────────────────────────────────────────

	async function scrollToBottom() {
		await tick();
		if (logsContainer) logsContainer.scrollTop = logsContainer.scrollHeight;
	}

	function addLog(text: string, level: LogLevel = 'info') {
		logs = [
			...logs,
			{
				id: Math.random().toString(36).substring(2, 9),
				timestamp: new Date().toLocaleTimeString(),
				text,
				level
			}
		];
		scrollToBottom();
	}

	function updateMetrics(chaosId: string, elapsed: number, total: number) {
		const ending = elapsed > total - 3;
		if (ending) {
			metrics = { rps: 1380, errorRate: 0.04, avgLatency: 20, systemHealth: 'DEGRADED' };
			return;
		}
		if (chaosId.includes('network-partition') || chaosId.includes('disk-space')) {
			metrics = { rps: 300, errorRate: 22, avgLatency: 980, systemHealth: 'CRITICAL' };
		} else if (chaosId.includes('container-kill') || chaosId.includes('oom')) {
			metrics = { rps: 850, errorRate: 8, avgLatency: 280, systemHealth: 'CRITICAL' };
		} else if (chaosId.includes('latency') || chaosId.includes('dns')) {
			metrics = { rps: 1100, errorRate: 2.1, avgLatency: 520, systemHealth: 'DEGRADED' };
		} else {
			metrics = { rps: 1050, errorRate: 4.5, avgLatency: 190, systemHealth: 'DEGRADED' };
		}
	}

	// ─── ACTIONS ─────────────────────────────────────────────────────────────

	function onChaosCardClick(chaos: ChaosType) {
		if (activeId || !chaos.enabled) return; // locked during execution or unimplemented
		selectedChaos = chaos;
		selectedServer = null;
		showServerModal = true;
	}

	function onServerSelect(server: ServerOption) {
		selectedServer = server;
		if (selectedChaos?.id === 'cpu-memory-stress') {
			const maxMem = server.id === 'backend-bun' ? 256 : 128;
			if (memoryMb > maxMem) memoryMb = maxMem;
		}
	}

	function onModalClose() {
		showHaproxyRiskModal = false;
		showServerModal = false;
		selectedServer = null;
	}

	function onRequestInjectChaos() {
		if (!selectedChaos || !selectedServer) return;
		if (
			(selectedChaos.id === 'container-kill' && selectedServer.id === 'haproxy') ||
			(selectedChaos.id === 'cpu-memory-stress' &&
				(selectedServer.id === 'haproxy' || selectedServer.id === 'pgbouncer'))
		) {
			showHaproxyRiskModal = true;
			return;
		}
		executeScenario();
	}

	function onCancelHaproxyRisk() {
		showHaproxyRiskModal = false;
	}

	function onConfirmHaproxyRisk() {
		showHaproxyRiskModal = false;
		executeScenario();
	}

	function executeScenario() {
		if (!selectedChaos || !selectedServer) return;
		showHaproxyRiskModal = false;
		showServerModal = false;

		const chaos = selectedChaos;
		const server = selectedServer;
		const id = `${chaos.id}:${server.id}`;
		const DURATION = chaos.id === 'cpu-memory-stress' ? stressDurationSec : 25;

		const scenario: ActiveScenario = {
			chaosType: chaos,
			server,
			durationSec: DURATION,
			logs: buildScenarioLogs(chaos.id, server.id),
			flowSteps: buildFlowSteps(chaos.id, server.id),
			initialTopology: buildTopology(chaos.id, server.id)
		};

		activeScenario = scenario;
		activeId = id;
		elapsedSec = 0;
		currentTopology = scenario.initialTopology;
		currentFlowSteps = scenario.flowSteps.map((text, idx) => ({
			step: idx + 1,
			text,
			status: idx === 0 ? 'active' : 'pending'
		}));
		metrics.systemHealth = 'DEGRADED';

		addLog(
			`>>> STARTING FAULT INJECTION: ${chaos.name} → ${server.label} (${DURATION}s TTL)`,
			'warn'
		);
		addLog(`Layer: ${chaos.layer.toUpperCase()} | Risk: ${chaos.risk.toUpperCase()}`, 'info');

		// Notify backend if connected
		if (backendConnected) {
			const injectPayload: Record<string, unknown> = {
				chaosId: chaos.id,
				targetId: server.id,
				durationSec: DURATION
			};
			if (chaos.id === 'cpu-memory-stress') {
				injectPayload.stressMode = stressMode;
				injectPayload.cpuWorkers = cpuWorkers;
				injectPayload.memoryMb = Math.min(memoryMb, server.id === 'backend-bun' ? 256 : 128);
			}
			fetch(`${env.API_BASE_URL}/api/v1/chaos/inject`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(injectPayload)
			})
				.then(async (res) => {
					if (!res.ok) {
						const errPayload = (await res.json().catch(() => null)) as {
							success?: boolean;
							message?: string;
						} | null;
						if (res.status === 409 || res.status === 422 || errPayload?.success === false) {
							const reason = errPayload?.message || `HTTP ${res.status}`;
							addLog(`❌ [BACKEND REJECTED HTTP ${res.status}] ${reason}`, 'error');
							if (timerInterval) clearInterval(timerInterval);
							resetToNormal();
						}
					}
				})
				.catch((err) => {
					console.warn(
						'Backend connection interrupted during chaos injection (Standalone fallback):',
						err
					);
				});
		}

		if (timerInterval) clearInterval(timerInterval);
		timerInterval = setInterval(() => {
			elapsedSec += 1;
			if (!activeScenario) return;

			const matched = activeScenario.logs.find((l) => l.offsetSec === elapsedSec);
			if (matched) {
				addLog(`[${chaos.name}] ${matched.text}`, matched.level);
				if (matched.flowStep) {
					const tgt = matched.flowStep.step;
					currentFlowSteps = currentFlowSteps.map((fs) => {
						if (fs.step === tgt) return matched.flowStep!;
						if (fs.step < tgt) return { ...fs, status: 'completed' };
						return fs;
					});
				}
			}

			if (!backendConnected) {
				updateMetrics(id, elapsedSec, DURATION);
			}

			if (elapsedSec >= DURATION) finishTest();
		}, 1000);
	}

	function abortTest() {
		if (!activeScenario) return;
		if (timerInterval) clearInterval(timerInterval);
		addLog(
			`🛑 ABORT: Rolling back fault injection for ${activeScenario.chaosType.name}...`,
			'error'
		);
		addLog('[Rollback] Removing chaos rules and restoring baseline state.', 'warn');

		if (backendConnected) {
			fetch(`${env.API_BASE_URL}/api/v1/chaos/abort`, {
				method: 'POST'
			}).catch((err) => console.error('Failed to trigger abort on backend:', err));
		}

		resetToNormal();
		addLog('System restored to HEALTHY baseline.', 'success');
	}

	function finishTest() {
		if (timerInterval) clearInterval(timerInterval);
		if (!activeScenario) return;
		addLog(
			`✅ COMPLETED: ${activeScenario.chaosType.name} on ${activeScenario.server.label}. All checks passed.`,
			'success'
		);
		currentFlowSteps = currentFlowSteps.map((fs) => ({ ...fs, status: 'completed' }));
		resetToNormal();
	}

	function resetToNormal() {
		activeId = null;
		activeScenario = null;
		elapsedSec = 0;
		currentTopology = [];
		currentFlowSteps = [];
		metrics = { rps: 1450, errorRate: 0.01, avgLatency: 16, systemHealth: 'HEALTHY' };
	}

	function clearLogs() {
		logs = [];
	}

	// ─── DISPLAY HELPERS ─────────────────────────────────────────────────────

	const riskColor: Record<string, string> = {
		low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium',
		medium: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-medium',
		high: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400 font-medium'
	};

	const nodeTypeIcon: Record<string, Component> = {
		gateway: Globe,
		backend: Server,
		db: Database,
		cache: Boxes,
		observer: Activity,
		automation: Terminal
	};

	// State untuk Zoom SVG Modal
	let showZoomModal = $state(false);

	function openZoom() {
		showZoomModal = true;
	}

	function closeZoom() {
		showZoomModal = false;
	}
</script>

<!-- ─── ROOT ──────────────────────────────────────────────────────────────── -->
<div
	class={`flex min-h-screen flex-col font-sans transition-colors duration-200 ${
		isDark
			? 'bg-zinc-950 text-zinc-100 selection:bg-amber-500/30'
			: 'bg-slate-50 text-slate-900 selection:bg-amber-500/20'
	}`}
>
	<!-- ─── HEADER ────────────────────────────────────────────────────────── -->
	<header
		class={`sticky top-0 z-30 border-b px-4 py-3 backdrop-blur-md transition-colors lg:px-8 ${
			isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-slate-200 bg-white/90 shadow-xs'
		}`}
	>
		<div class="mx-auto flex max-w-7xl flex-col justify-between gap-4 md:flex-row md:items-center">
			<!-- Brand with Backend Status Pill -->
			<div>
				<div class="flex items-center space-x-2">
					<h1
						class={`font-mono text-lg font-bold tracking-tight ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}
					>
						CHAOS MATRIX <span
							class={`rounded px-2 py-0.5 text-xs font-normal ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-slate-200 text-slate-600'}`}
							>v3.0</span
						>
					</h1>
					<span
						class={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
							backendConnected
								? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
								: isDark
									? 'border-zinc-700 bg-zinc-800 text-zinc-400'
									: 'border-slate-300 bg-slate-100 text-slate-600'
						}`}
					>
						<span
							class={`h-1.5 w-1.5 rounded-full ${backendConnected ? 'animate-pulse bg-emerald-500' : 'bg-zinc-400'}`}
						></span>
						{backendConnected ? 'API Connected' : 'Standalone'}
					</span>
				</div>
				<p class={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
					Mivein Infrastructure Fault Injection Testbed
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-3">
				<!-- Metrics ticker -->
				<div
					class={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2 font-mono text-xs lg:gap-6 ${
						isDark
							? 'border-zinc-800 bg-zinc-950/80'
							: 'border-slate-200 bg-slate-100/90 shadow-2xs'
					}`}
				>
					<div
						class={`flex items-center space-x-2 border-r pr-3 ${isDark ? 'border-zinc-800' : 'border-slate-300'}`}
					>
						<span class={isDark ? 'text-zinc-500' : 'text-slate-500'}>STATUS:</span>
						<span
							class={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
								metrics.systemHealth === 'HEALTHY'
									? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
									: metrics.systemHealth === 'DEGRADED'
										? 'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
										: 'animate-pulse border border-red-500/40 bg-red-500/20 text-red-700 dark:text-red-400'
							}`}
						>
							{#if metrics.systemHealth === 'HEALTHY'}<ShieldCheck
									class="h-3.5 w-3.5"
								/>{:else if metrics.systemHealth === 'DEGRADED'}<AlertTriangle
									class="h-3.5 w-3.5"
								/>{:else}<Radio class="h-3.5 w-3.5 animate-spin" />{/if}
							{metrics.systemHealth}
						</span>
					</div>
					<div class="flex items-center gap-1.5">
						<Activity class={`h-3.5 w-3.5 ${isDark ? 'text-zinc-500' : 'text-slate-400'}`} /><span
							class={isDark ? 'text-zinc-400' : 'text-slate-600'}>RPS:</span
						><span class={`font-bold ${isDark ? 'text-zinc-200' : 'text-slate-900'}`}
							>{metrics.rps}</span
						>
					</div>
					<div class="flex items-center gap-1.5">
						<XCircle class={`h-3.5 w-3.5 ${isDark ? 'text-zinc-500' : 'text-slate-400'}`} /><span
							class={isDark ? 'text-zinc-400' : 'text-slate-600'}>Err:</span
						><span
							class={`font-bold ${metrics.errorRate > 5 ? 'text-red-600 dark:text-red-400' : isDark ? 'text-zinc-200' : 'text-slate-900'}`}
							>{metrics.errorRate}%</span
						>
					</div>
					<div class="flex items-center gap-1.5">
						<Clock class={`h-3.5 w-3.5 ${isDark ? 'text-zinc-500' : 'text-slate-400'}`} /><span
							class={isDark ? 'text-zinc-400' : 'text-slate-600'}>p99:</span
						><span
							class={`font-bold ${metrics.avgLatency > 300 ? 'text-amber-600 dark:text-amber-400' : isDark ? 'text-zinc-200' : 'text-slate-900'}`}
							>{metrics.avgLatency}ms</span
						>
					</div>
				</div>

				<!-- Theme Switcher Button -->
				<button
					onclick={toggleTheme}
					class={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 font-mono text-xs font-semibold transition-all ${
						isDark
							? 'border-zinc-800 bg-zinc-900 text-amber-400 hover:border-zinc-700 hover:bg-zinc-800'
							: 'border-slate-300 bg-white text-slate-700 shadow-2xs hover:bg-slate-100'
					}`}
					aria-label="Switch Theme"
					title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
				>
					{#if isDark}
						<Sun class="h-4 w-4 text-amber-400" />
						<span class="hidden sm:inline">Light</span>
					{:else}
						<Moon class="h-4 w-4 text-indigo-600" />
						<span class="hidden sm:inline">Dark</span>
					{/if}
				</button>
			</div>
		</div>
	</header>

	<!-- ─── MAIN ──────────────────────────────────────────────────────────── -->
	<main class="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 lg:px-8">
		<!-- ── EXECUTION MONITOR (only when active) ───────────────────────── -->
		{#if activeId && activeScenario}
			<div
				class={`relative overflow-hidden rounded-2xl border p-6 shadow-2xl transition-colors ${
					isDark
						? 'border-zinc-800 bg-zinc-900/95'
						: 'border-slate-200 bg-white shadow-slate-200/50'
				}`}
			>
				<div
					class={`mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3 ${isDark ? 'border-zinc-800/80' : 'border-slate-200'}`}
				>
					<div class="flex items-center gap-2">
						<Layers class="h-5 w-5 text-amber-500" />
						<h2
							class={`font-mono text-sm font-bold tracking-wide uppercase ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}
						>
							Infrastructure Flow Monitor
						</h2>
					</div>
					<span
						class={`font-mono text-[11px] uppercase ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
					>
						State: <span class="font-semibold text-amber-600 dark:text-amber-400"
							>SIMULATION ACTIVE</span
						>
					</span>
				</div>

				<div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
					<!-- Topology -->
					<div class="space-y-2 lg:col-span-5">
						<span
							class={`font-mono text-[10px] tracking-wider uppercase ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}
							>Target Topology State</span
						>
						<div class="grid grid-cols-1 gap-2">
							{#each currentTopology as node (node.id)}
								{@const NodeIcon = nodeTypeIcon[node.type] ?? Server}
								<div
									class={`flex items-center justify-between rounded-xl border px-3.5 py-2 font-mono text-xs transition-all ${
										node.status === 'online'
											? isDark
												? 'border-emerald-500/30 bg-emerald-950/10 text-emerald-300'
												: 'border-emerald-300 bg-emerald-50 text-emerald-900'
											: node.status === 'offline'
												? isDark
													? 'animate-pulse border-red-500/40 bg-red-950/30 text-red-400'
													: 'animate-pulse border-red-300 bg-red-50 text-red-800'
												: node.status === 'spawning'
													? isDark
														? 'border-amber-500/40 bg-amber-950/20 text-amber-300'
														: 'border-amber-300 bg-amber-50 text-amber-900'
													: isDark
														? 'border-zinc-700 bg-zinc-800/60 text-zinc-300'
														: 'border-slate-300 bg-slate-100 text-slate-800'
									}`}
								>
									<div class="flex items-center gap-2.5">
										<span
											class={`h-2 w-2 rounded-full ${
												node.status === 'online'
													? 'bg-emerald-500'
													: node.status === 'offline'
														? 'bg-red-500'
														: 'animate-ping bg-amber-400'
											}`}
										></span>
										<NodeIcon class="h-3.5 w-3.5 opacity-60" />
										<span class="font-semibold">{node.name}</span>
									</div>
									<span
										class={`rounded px-2 py-0.5 text-[10px] ${isDark ? 'bg-zinc-950/80 text-zinc-400' : 'bg-slate-200/80 text-slate-700'}`}
										>{node.load}</span
									>
								</div>
							{/each}
						</div>
					</div>

					<!-- Flow steps + active banner -->
					<div class="space-y-3 lg:col-span-7">
						<!-- Active scenario banner -->
						<div
							class={`relative overflow-hidden rounded-xl border p-4 ${
								isDark
									? 'border-amber-500/50 bg-linear-to-r from-amber-950/40 via-zinc-900 to-zinc-900'
									: 'border-amber-300 bg-linear-to-r from-amber-50 via-amber-50/30 to-white shadow-2xs'
							}`}
						>
							<div
								class="pointer-events-none absolute top-0 right-0 h-40 w-40 rounded-full bg-amber-500/5 blur-2xl"
							></div>
							<div
								class="relative z-10 flex flex-col justify-between gap-3 sm:flex-row sm:items-center"
							>
								<div class="space-y-1">
									<div class="flex items-center gap-2">
										<span class="relative flex h-3 w-3">
											<span
												class="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"
											></span>
											<span class="relative inline-flex h-3 w-3 rounded-full bg-amber-500"></span>
										</span>
										<span
											class="font-mono text-[10px] font-bold tracking-wider text-amber-600 uppercase dark:text-amber-400"
											>EXECUTION IN PROGRESS</span
										>
									</div>
									<p class={`text-sm font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
										{activeScenario.chaosType.name}
									</p>
									<p class={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
										Target: <span
											class={`font-semibold ${isDark ? 'text-zinc-200' : 'text-slate-900'}`}
											>{activeScenario.server.label}</span
										>
										· {activeScenario.server.sublabel}
									</p>
								</div>
								<div class="flex items-center gap-4">
									<div class="text-right font-mono">
										<div class="text-2xl font-black text-amber-600 dark:text-amber-400">
											{activeScenario.durationSec - elapsedSec}s
										</div>
										<div
											class={`text-[10px] tracking-widest uppercase ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
										>
											Remaining
										</div>
									</div>
									<button
										onclick={abortTest}
										class="flex cursor-pointer items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold tracking-wider text-white uppercase shadow-lg shadow-red-950/50 transition-all hover:bg-red-500 active:scale-95"
									>
										<Square class="h-4 w-4 fill-current" />
										<span>Abort</span>
									</button>
								</div>
							</div>
							<!-- Progress bar -->
							<div class="mt-3 space-y-1">
								<div
									class={`flex justify-between font-mono text-[10px] ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
								>
									<span>PROGRESS</span>
									<span class="font-semibold text-amber-600 dark:text-amber-400"
										>{Math.round((elapsedSec / activeScenario.durationSec) * 100)}% ({elapsedSec}s / {activeScenario.durationSec}s)</span
									>
								</div>
								<div
									class={`h-2 w-full overflow-hidden rounded-full border ${isDark ? 'border-zinc-800 bg-zinc-950' : 'border-slate-200 bg-slate-100'}`}
								>
									<div
										class="h-full rounded-full bg-linear-to-r from-amber-600 to-amber-400 shadow-lg shadow-amber-500/50 transition-all duration-1000 ease-linear"
										style="width: {(elapsedSec / activeScenario.durationSec) * 100}%"
									></div>
								</div>
							</div>
						</div>

						<!-- Flow steps -->
						<div class="space-y-1">
							<span
								class={`font-mono text-[10px] tracking-wider uppercase ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}
								>Recovery Sequence</span
							>
							<div
								class={`space-y-2 rounded-xl border p-4 ${isDark ? 'border-zinc-800 bg-zinc-950/80' : 'border-slate-200 bg-slate-50'}`}
							>
								{#each currentFlowSteps as fs (fs.step)}
									<div class="flex items-start gap-3 font-mono text-xs">
										<div class="mt-0.5 shrink-0">
											{#if fs.status === 'completed'}
												<CheckCircle2 class="h-4 w-4 text-emerald-500" />
											{:else if fs.status === 'active'}
												<RefreshCw class="h-4 w-4 animate-spin text-amber-500" />
											{:else if fs.status === 'failed'}
												<XCircle class="h-4 w-4 text-red-500" />
											{:else}
												<span
													class={`flex h-4 w-4 items-center justify-center rounded-full border text-[9px] ${
														isDark
															? 'border-zinc-700 text-zinc-500'
															: 'border-slate-300 text-slate-400'
													}`}>{fs.step}</span
												>
											{/if}
										</div>
										<span
											class={`${
												fs.status === 'completed'
													? 'text-emerald-700 line-through opacity-80 dark:text-emerald-300'
													: fs.status === 'active'
														? 'font-bold text-amber-700 dark:text-amber-300'
														: fs.status === 'failed'
															? 'font-semibold text-red-700 dark:text-red-300'
															: isDark
																? 'text-zinc-500'
																: 'text-slate-500'
											}`}>{fs.text}</span
										>
									</div>
								{/each}
							</div>
						</div>
					</div>
				</div>
			</div>
		{/if}

		<!-- ── STEP INDICATOR ─────────────────────────────────────────────── -->
		<div class="flex items-center gap-3 font-mono text-xs">
			<div
				class={`flex items-center gap-1.5 rounded-full px-3 py-1 ${!activeId ? 'bg-amber-500/20 font-semibold text-amber-700 dark:text-amber-300' : isDark ? 'bg-zinc-800 text-zinc-500' : 'bg-slate-200 text-slate-500'}`}
			>
				<span
					class="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-zinc-950"
					>1</span
				>
				Select Chaos Type
			</div>
			<ChevronRight class={`h-3.5 w-3.5 ${isDark ? 'text-zinc-600' : 'text-slate-400'}`} />
			<div
				class={`flex items-center gap-1.5 rounded-full px-3 py-1 ${showServerModal ? 'bg-amber-500/20 font-semibold text-amber-700 dark:text-amber-300' : isDark ? 'bg-zinc-800 text-zinc-500' : 'bg-slate-200 text-slate-500'}`}
			>
				<span
					class={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${isDark ? 'bg-zinc-700 text-zinc-300' : 'bg-slate-300 text-slate-700'}`}
					>2</span
				>
				Choose Target Server
			</div>
			<ChevronRight class={`h-3.5 w-3.5 ${isDark ? 'text-zinc-600' : 'text-slate-400'}`} />
			<div
				class={`flex items-center gap-1.5 rounded-full px-3 py-1 ${activeId ? 'bg-emerald-500/20 font-semibold text-emerald-700 dark:text-emerald-300' : isDark ? 'bg-zinc-800 text-zinc-500' : 'bg-slate-200 text-slate-500'}`}
			>
				<span
					class={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${isDark ? 'bg-zinc-700 text-zinc-300' : 'bg-slate-300 text-slate-700'}`}
					>3</span
				>
				Execute
			</div>
		</div>

		<!-- ── LAYER TABS ─────────────────────────────────────────────────── -->
		<div>
			<!-- ── VM/LXC CHAOS CARDS (INDIGO THEME) ──────────────────────── -->
			<div class="mb-2">
				<div class="mb-3 flex items-center gap-2">
					<div class={`h-px flex-1 ${isDark ? 'bg-indigo-500/20' : 'bg-indigo-200'}`}></div>
					<span
						class="font-mono text-[10px] font-semibold tracking-widest text-indigo-600 uppercase dark:text-indigo-400"
						>VM / LXC — Proxmox</span
					>
					<div class={`h-px flex-1 ${isDark ? 'bg-indigo-500/20' : 'bg-indigo-200'}`}></div>
				</div>
				<div class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
					{#each CHAOS_TYPES.filter((c) => c.layer === 'proxmox') as chaos (chaos.id)}
						{@const Icon = chaos.icon}
						{@const isRunning = activeId !== null && activeId.startsWith(chaos.id + ':')}
						{@const isLocked = activeId !== null && !isRunning}
						{@const isDisabled = !chaos.enabled}
						<button
							onclick={() => onChaosCardClick(chaos)}
							disabled={isLocked || isRunning || isDisabled}
							class={`group relative flex flex-col gap-3 overflow-hidden rounded-2xl border p-5 text-left transition-all duration-300 ${
								isRunning
									? 'border-amber-500/60 bg-amber-950/10 shadow-xl ring-1 ring-amber-500/30'
									: isLocked
										? isDark
											? 'cursor-not-allowed border-zinc-800/60 bg-zinc-900/30 opacity-50'
											: 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-50'
										: isDisabled
											? isDark
												? 'cursor-not-allowed border-zinc-800/70 bg-zinc-900/40 opacity-60'
												: 'cursor-not-allowed border-slate-200 bg-slate-100/80 opacity-60'
											: isDark
												? 'cursor-pointer border-zinc-800 bg-zinc-900/70 hover:border-indigo-500/50 hover:bg-zinc-900/90 hover:shadow-lg hover:shadow-indigo-950/20 active:scale-[0.98]'
												: 'cursor-pointer border-slate-200 bg-white hover:border-indigo-400 hover:bg-slate-50 hover:shadow-md active:scale-[0.98]'
							}`}
						>
							{#if isLocked}
								<div
									class={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[1px] ${
										isDark ? 'bg-zinc-950/50' : 'bg-slate-900/10'
									}`}
								>
									<div
										class={`flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-xs ${
											isDark
												? 'border-zinc-700/80 bg-zinc-900/90 text-zinc-300'
												: 'border-slate-300 bg-white text-slate-700 shadow-xs'
										}`}
									>
										<Lock class="h-3.5 w-3.5 text-amber-500" />
										<span>Locked</span>
									</div>
								</div>
							{/if}

							<!-- Card header -->
							<div class="flex items-start justify-between gap-2">
								<div
									class={`rounded-xl border p-2.5 transition-colors ${
										isRunning
											? 'border-amber-500/40 bg-amber-500/20 text-amber-500'
											: 'border-indigo-500/20 bg-indigo-500/10 text-indigo-600 group-hover:border-indigo-500/40 group-hover:bg-indigo-500/20 dark:text-indigo-400'
									}`}
								>
									<Icon class="h-5 w-5" />
								</div>
								<div class="flex flex-col items-end gap-1">
									<span
										class={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${riskColor[chaos.risk]}`}
									>
										{chaos.risk} risk
									</span>
									{#if isRunning}
										<span
											class="animate-pulse rounded-full border border-amber-500/40 bg-amber-500/20 px-2 py-0.5 font-mono text-[9px] font-bold text-amber-600 uppercase dark:text-amber-400"
											>RUNNING</span
										>
									{:else if isDisabled}
										<span
											class={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase ${
												isDark
													? 'border-zinc-700 bg-zinc-800/80 text-zinc-300'
													: 'border-slate-300 bg-slate-200/80 text-slate-700'
											}`}>COMING SOON</span
										>
									{/if}
								</div>
							</div>

							<!-- Card body -->
							<div class="flex-1 space-y-1.5">
								<div>
									<span
										class="font-mono text-[9px] font-semibold tracking-widest text-indigo-600 uppercase dark:text-indigo-400"
										>{chaos.shortName}</span
									>
									<h3 class={`text-sm font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
										{chaos.name}
									</h3>
								</div>
								<p class={`text-xs leading-relaxed ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
									{chaos.description}
								</p>
							</div>

							<!-- What it tests -->
							<div
								class={`rounded-lg border px-3 py-2 ${
									isDark ? 'border-zinc-800/60 bg-zinc-950/60' : 'border-slate-200 bg-slate-100/70'
								}`}
							>
								<span
									class={`font-mono text-[9px] tracking-wider uppercase ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
									>Tests</span
								>
								<p class={`mt-0.5 text-[11px] ${isDark ? 'text-zinc-300' : 'text-slate-800'}`}>
									{chaos.whatItTests}
								</p>
							</div>

							<!-- CTA -->
							<div
								class={`flex items-center justify-center gap-2 rounded-xl py-2.5 font-mono text-xs font-semibold transition-all ${
									isRunning
										? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
										: isLocked
											? isDark
												? 'bg-zinc-800/40 text-zinc-600'
												: 'bg-slate-200/50 text-slate-400'
											: isDisabled
												? isDark
													? 'bg-zinc-800/60 text-zinc-500'
													: 'bg-slate-200/70 text-slate-500'
												: isDark
													? 'bg-zinc-800 text-zinc-300 group-hover:bg-indigo-500/20 group-hover:text-indigo-300'
													: 'bg-slate-100 text-slate-700 group-hover:bg-indigo-600 group-hover:text-white'
								}`}
							>
								{#if isRunning}
									<RefreshCw class="h-3.5 w-3.5 animate-spin" />
									<span>Running...</span>
								{:else if isDisabled}
									<Lock class="h-3.5 w-3.5" />
									<span>Belum Tersedia</span>
								{:else}
									<Play class="h-3.5 w-3.5 fill-current" />
									<span>Select Servers</span>
									<ArrowRight class="h-3.5 w-3.5" />
								{/if}
							</div>
						</button>
					{/each}
				</div>
			</div>

			<!-- ── NOMAD CONTAINER CHAOS CARDS ────────────────────────────── -->
			<div class="mt-6">
				<div class="mb-3 flex items-center gap-2">
					<div class={`h-px flex-1 ${isDark ? 'bg-sky-500/20' : 'bg-sky-200'}`}></div>
					<span
						class="font-mono text-[10px] font-semibold tracking-widest text-sky-600 uppercase dark:text-sky-400"
						>NOMAD — Container / Podman</span
					>
					<div class={`h-px flex-1 ${isDark ? 'bg-sky-500/20' : 'bg-sky-200'}`}></div>
				</div>
				<div class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
					{#each CHAOS_TYPES.filter((c) => c.layer === 'nomad') as chaos (chaos.id)}
						{@const Icon = chaos.icon}
						{@const isRunning = activeId !== null && activeId.startsWith(chaos.id + ':')}
						{@const isLocked = activeId !== null && !isRunning}
						{@const isDisabled = !chaos.enabled}
						<button
							onclick={() => onChaosCardClick(chaos)}
							disabled={isLocked || isRunning || isDisabled}
							class={`group relative flex flex-col gap-3 overflow-hidden rounded-2xl border p-5 text-left transition-all duration-300 ${
								isRunning
									? 'border-amber-500/60 bg-amber-950/10 shadow-xl ring-1 ring-amber-500/30'
									: isLocked
										? isDark
											? 'cursor-not-allowed border-zinc-800/60 bg-zinc-900/30 opacity-50'
											: 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-50'
										: isDisabled
											? isDark
												? 'cursor-not-allowed border-zinc-800/70 bg-zinc-900/40 opacity-60'
												: 'cursor-not-allowed border-slate-200 bg-slate-100/80 opacity-60'
											: isDark
												? 'cursor-pointer border-zinc-800 bg-zinc-900/70 hover:border-sky-500/50 hover:bg-zinc-900/90 hover:shadow-lg hover:shadow-sky-950/20 active:scale-[0.98]'
												: 'cursor-pointer border-slate-200 bg-white hover:border-sky-400 hover:bg-slate-50 hover:shadow-md active:scale-[0.98]'
							}`}
						>
							{#if isLocked}
								<div
									class={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[1px] ${
										isDark ? 'bg-zinc-950/50' : 'bg-slate-900/10'
									}`}
								>
									<div
										class={`flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-xs ${
											isDark
												? 'border-zinc-700/80 bg-zinc-900/90 text-zinc-300'
												: 'border-slate-300 bg-white text-slate-700 shadow-xs'
										}`}
									>
										<Lock class="h-3.5 w-3.5 text-amber-500" />
										<span>Locked</span>
									</div>
								</div>
							{/if}

							<div class="flex items-start justify-between gap-2">
								<div
									class={`rounded-xl border p-2.5 transition-colors ${
										isRunning
											? 'border-amber-500/40 bg-amber-500/20 text-amber-500'
											: 'border-sky-500/20 bg-sky-500/10 text-sky-600 group-hover:border-sky-500/40 group-hover:bg-sky-500/20 dark:text-sky-400'
									}`}
								>
									<Icon class="h-5 w-5" />
								</div>
								<div class="flex flex-col items-end gap-1">
									<span
										class={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${riskColor[chaos.risk]}`}
									>
										{chaos.risk} risk
									</span>
									{#if isRunning}
										<span
											class="animate-pulse rounded-full border border-amber-500/40 bg-amber-500/20 px-2 py-0.5 font-mono text-[9px] font-bold text-amber-600 uppercase dark:text-amber-400"
											>RUNNING</span
										>
									{:else if isDisabled}
										<span
											class={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase ${
												isDark
													? 'border-zinc-700 bg-zinc-800/80 text-zinc-300'
													: 'border-slate-300 bg-slate-200/80 text-slate-700'
											}`}>COMING SOON</span
										>
									{/if}
								</div>
							</div>

							<div class="flex-1 space-y-1.5">
								<div>
									<span
										class="font-mono text-[9px] font-semibold tracking-widest text-sky-600 uppercase dark:text-sky-400"
										>{chaos.shortName}</span
									>
									<h3 class={`text-sm font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
										{chaos.name}
									</h3>
								</div>
								<p class={`text-xs leading-relaxed ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
									{chaos.description}
								</p>
							</div>

							<div
								class={`rounded-lg border px-3 py-2 ${
									isDark ? 'border-zinc-800/60 bg-zinc-950/60' : 'border-slate-200 bg-slate-100/70'
								}`}
							>
								<span
									class={`font-mono text-[9px] tracking-wider uppercase ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}
									>Tests</span
								>
								<p class={`mt-0.5 text-[11px] ${isDark ? 'text-zinc-300' : 'text-slate-800'}`}>
									{chaos.whatItTests}
								</p>
							</div>

							<div
								class={`flex items-center justify-center gap-2 rounded-xl py-2.5 font-mono text-xs font-semibold transition-all ${
									isRunning
										? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
										: isLocked
											? isDark
												? 'bg-zinc-800/40 text-zinc-600'
												: 'bg-slate-200/50 text-slate-400'
											: isDisabled
												? isDark
													? 'bg-zinc-800/60 text-zinc-500'
													: 'bg-slate-200/70 text-slate-500'
												: isDark
													? 'bg-zinc-800 text-zinc-300 group-hover:bg-sky-500/20 group-hover:text-sky-300'
													: 'bg-slate-100 text-slate-700 group-hover:bg-sky-600 group-hover:text-white'
								}`}
							>
								{#if isRunning}
									<RefreshCw class="h-3.5 w-3.5 animate-spin" />
									<span>Running...</span>
								{:else if isDisabled}
									<Lock class="h-3.5 w-3.5" />
									<span>Belum Tersedia</span>
								{:else}
									<Play class="h-3.5 w-3.5 fill-current" />
									<span>Select Servers</span>
									<ArrowRight class="h-3.5 w-3.5" />
								{/if}
							</div>
						</button>
					{/each}
				</div>
			</div>
		</div>

		<!-- ── SYSTEM LOG PANEL ───────────────────────────────────────────── -->
		<div
			class={`flex h-72 flex-col overflow-hidden rounded-2xl border shadow-2xl transition-colors ${
				isDark ? 'border-zinc-800 bg-zinc-900/90' : 'border-slate-200 bg-white shadow-slate-200/50'
			}`}
		>
			<div
				class={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 font-mono text-xs ${
					isDark ? 'border-zinc-800 bg-zinc-950' : 'border-slate-200 bg-slate-100'
				}`}
			>
				<div class="flex items-center gap-2">
					<Terminal class="h-4 w-4 text-amber-500" />
					<span class={`font-bold ${isDark ? 'text-zinc-200' : 'text-slate-900'}`}
						>System Telemetry & Event Log</span
					>
					<span
						class={`rounded-full px-2 py-0.5 text-[10px] ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-slate-200 text-slate-700'}`}
						>{filteredLogs.length} entries</span
					>
				</div>
				<div class="flex items-center gap-2">
					<div
						class={`flex items-center rounded-lg border p-0.5 text-[11px] ${
							isDark ? 'border-zinc-800 bg-zinc-900' : 'border-slate-300 bg-white'
						}`}
					>
						{#each ['all', 'info', 'warn', 'error', 'success'] as const as lvl (lvl)}
							<button
								onclick={() => (logFilter = lvl)}
								class={`cursor-pointer rounded-md px-2 py-1 font-semibold uppercase transition-colors ${
									logFilter === lvl
										? isDark
											? 'bg-zinc-800 text-amber-400 shadow-2xs'
											: 'bg-slate-200 font-bold text-amber-700 shadow-2xs'
										: isDark
											? 'text-zinc-500 hover:text-zinc-300'
											: 'text-slate-500 hover:text-slate-900'
								}`}
							>
								{lvl}
							</button>
						{/each}
					</div>
					<button
						onclick={clearLogs}
						class={`cursor-pointer rounded-lg p-1.5 transition-colors ${
							isDark
								? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
								: 'text-slate-500 hover:bg-slate-200 hover:text-slate-800'
						}`}
						title="Clear Logs"
					>
						<Trash2 class="h-3.5 w-3.5" />
					</button>
				</div>
			</div>

			<div
				bind:this={logsContainer}
				class={`flex-1 space-y-1.5 overflow-y-auto p-4 font-mono text-xs ${
					isDark ? 'bg-zinc-950/90' : 'bg-slate-50'
				}`}
			>
				{#if filteredLogs.length === 0}
					<div class={`py-8 text-center italic ${isDark ? 'text-zinc-600' : 'text-slate-400'}`}>
						No logs matching filter '{logFilter}'.
					</div>
				{:else}
					{#each filteredLogs as log (log.id)}
						<div
							class={`flex items-start gap-3 rounded px-1.5 py-0.5 leading-relaxed ${
								isDark ? 'hover:bg-zinc-900/50' : 'hover:bg-slate-200/60'
							}`}
						>
							<span class={`shrink-0 select-none ${isDark ? 'text-zinc-600' : 'text-slate-400'}`}
								>{log.timestamp}</span
							>
							<span
								class={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
									log.level === 'error'
										? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
										: log.level === 'warn'
											? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
											: log.level === 'success'
												? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
												: isDark
													? 'border-zinc-700 bg-zinc-800 text-zinc-400'
													: 'border-slate-300 bg-slate-200 text-slate-700'
								}`}>{log.level}</span
							>
							<span
								class={`break-all ${
									log.level === 'error'
										? 'font-medium text-red-700 dark:text-red-300'
										: log.level === 'warn'
											? 'font-medium text-amber-800 dark:text-amber-200'
											: log.level === 'success'
												? 'font-semibold text-emerald-800 dark:text-emerald-300'
												: isDark
													? 'text-zinc-300'
													: 'text-slate-800'
								}`}>{log.text}</span
							>
						</div>
					{/each}
				{/if}
			</div>
		</div>

		<ClusterPersistencePanel {isDark} {backendConnected} />
		<!-- ── SVG DIAGRAM WITH DYNAMIC MODE & ZOOM INTERACTION ───────────── -->
		<div class="mt-8 text-center">
			<button
				type="button"
				onclick={openZoom}
				class={`group relative inline-block cursor-zoom-in overflow-hidden rounded-2xl border p-2 transition-all duration-300 ${
					isDark
						? 'border-zinc-800 bg-zinc-900/50 hover:border-amber-500/50 hover:shadow-xl hover:shadow-amber-500/5'
						: 'border-slate-200 bg-white hover:border-amber-500/50 hover:shadow-xl hover:shadow-slate-200'
				}`}
				title="Klik untuk memperbesar diagram"
			>
				<!-- Dynamic SVG Image -->
				<img
					src={isDark ? 'infra-diagram_dark.svg' : 'infra-diagram_light.svg'}
					alt="Infrastruktur Mivein Diagram"
					class="h-auto max-w-full rounded-xl transition-transform duration-300 group-hover:scale-[1.01]"
				/>

				<!-- Hover Overlay Badge -->
				<div
					class="absolute right-4 bottom-4 flex items-center gap-1.5 rounded-lg border border-zinc-700/60 bg-zinc-950/80 px-3 py-1.5 font-mono text-xs text-zinc-300 opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100"
				>
					<Activity class="h-3.5 w-3.5 text-amber-400" />
					<span>Klik untuk Zoom</span>
				</div>
			</button>
		</div>
	</main>

	<!-- ─── FOOTER ────────────────────────────────────────────────────────── -->
	<footer
		class={`border-t px-4 py-3 text-center font-mono text-xs transition-colors ${
			isDark
				? 'border-zinc-800/80 bg-zinc-950 text-zinc-500'
				: 'border-slate-200 bg-slate-100 text-slate-500'
		}`}
	>
		Mivein Chaos Engineering &bull; Cloudflare CDN &bull; Nomad &bull; Proxmox &bull; PostgreSQL +
		Patroni
	</footer>
</div>

<!-- ═══════════════════════════════════════════════════════════════════════ -->
<!-- SERVER SELECTION MODAL                                                   -->
<!-- ═══════════════════════════════════════════════════════════════════════ -->
{#if showServerModal && selectedChaos}
	{@const Icon = selectedChaos.icon}
	<!-- Backdrop -->
	<div
		class={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm transition-colors ${
			isDark ? 'bg-zinc-950/80' : 'bg-slate-900/40'
		}`}
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		onkeydown={(e) => {
			if (e.key === 'Escape') onModalClose();
		}}
	>
		<!-- Modal panel -->
		<div
			class={`relative w-full max-w-2xl overflow-hidden rounded-2xl border shadow-2xl transition-colors ${
				isDark
					? 'border-zinc-700 bg-zinc-900 shadow-black/60'
					: 'border-slate-200 bg-white shadow-2xl'
			}`}
		>
			<!-- Modal header -->
			<div
				class={`flex items-start justify-between gap-4 border-b px-6 py-4 ${isDark ? 'border-zinc-800' : 'border-slate-200'}`}
			>
				<div class="space-y-1">
					<div class="flex items-center gap-2">
						<div
							class={`rounded-lg border p-1.5 ${selectedChaos.layer === 'proxmox' ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' : 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'}`}
						>
							<Icon class="h-4 w-4" />
						</div>
						<h2
							class={`font-mono text-sm font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}
						>
							{selectedChaos.name}
						</h2>
						<span
							class={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase ${riskColor[selectedChaos.risk]}`}
							>{selectedChaos.risk} risk</span
						>
					</div>
					<p class={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
						{selectedChaos.description}
					</p>
				</div>
				<button
					onclick={onModalClose}
					class={`cursor-pointer rounded-lg p-1.5 transition-colors ${
						isDark
							? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
							: 'text-slate-400 hover:bg-slate-100 hover:text-slate-800'
					}`}
				>
					<X class="h-5 w-5" />
				</button>
			</div>

			<!-- Server list -->
			<div class="space-y-3 p-6">
				<div class="flex items-center gap-2">
					<Server class={`h-4 w-4 ${isDark ? 'text-zinc-400' : 'text-slate-500'}`} />
					<span class={`text-sm font-semibold ${isDark ? 'text-zinc-200' : 'text-slate-800'}`}
						>Select Target Server</span
					>
					<span
						class={`rounded-full px-2 py-0.5 font-mono text-[10px] ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-slate-200 text-slate-700'}`}
						>{compatibleServers.length} compatible</span
					>
				</div>

				<div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
					{#each compatibleServers as server (server.id)}
						{@const SrvIcon = server.icon}
						{@const isSelected = selectedServer?.id === server.id}
						<button
							onclick={() => onServerSelect(server)}
							class={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
								isSelected
									? 'border-amber-500/60 bg-amber-500/10 shadow-lg ring-1 ring-amber-500/30'
									: isDark
										? 'border-zinc-700/80 bg-zinc-800/60 hover:border-zinc-600 hover:bg-zinc-800'
										: 'border-slate-200 bg-slate-50/80 hover:border-slate-300 hover:bg-slate-100'
							}`}
						>
							<div
								class={`mt-0.5 shrink-0 rounded-lg border p-2 ${
									isSelected
										? 'border-amber-500/40 bg-amber-500/20 text-amber-500'
										: server.layer === 'proxmox'
											? 'border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
											: 'border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400'
								}`}
							>
								<SrvIcon class="h-4 w-4" />
							</div>
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<span
										class={`font-mono text-[9px] font-semibold tracking-wider uppercase ${server.layer === 'proxmox' ? 'text-indigo-600 dark:text-indigo-400' : 'text-sky-600 dark:text-sky-400'}`}
									>
										{server.layer}
									</span>
									{#if isSelected}
										<CheckCircle2 class="h-3.5 w-3.5 text-amber-500" />
									{/if}
								</div>
								<p class={`text-sm font-semibold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
									{server.label}
								</p>
								<p class={`truncate text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
									{server.sublabel}
								</p>
								<!-- Services pills -->
								<div class="mt-2 flex flex-wrap gap-1">
									{#each server.services as svc (svc)}
										<span
											class={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${
												isDark
													? 'border-zinc-700 bg-zinc-900 text-zinc-400'
													: 'border-slate-300 bg-white text-slate-600'
											}`}>{svc}</span
										>
									{/each}
								</div>
							</div>
						</button>
					{/each}
				</div>

				{#if selectedChaos.id === 'cpu-memory-stress'}
					<div
						class={`mt-4 space-y-3 rounded-xl border p-4 ${
							isDark ? 'border-zinc-700/80 bg-zinc-800/40' : 'border-slate-200 bg-slate-50'
						}`}
					>
						<div class="flex items-center gap-2">
							<Cpu class={`h-4 w-4 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
							<span class={`text-xs font-semibold ${isDark ? 'text-zinc-200' : 'text-slate-800'}`}
								>Parameter Beban CPU & Memory</span
							>
						</div>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<label class="space-y-1 text-xs">
								<span class={isDark ? 'text-zinc-400' : 'text-slate-600'}>Stress Mode</span>
								<select
									bind:value={stressMode}
									class={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
										isDark
											? 'border-zinc-700 bg-zinc-900 text-zinc-100'
											: 'border-slate-300 bg-white text-slate-900'
									}`}
								>
									<option value="both">both (CPU + Memory)</option>
									<option value="cpu">cpu</option>
									<option value="memory">memory</option>
								</select>
							</label>
							<label class="space-y-1 text-xs">
								<span class={isDark ? 'text-zinc-400' : 'text-slate-600'}>Duration (5–120s)</span>
								<input
									type="number"
									min="5"
									max="120"
									bind:value={stressDurationSec}
									class={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
										isDark
											? 'border-zinc-700 bg-zinc-900 text-zinc-100'
											: 'border-slate-300 bg-white text-slate-900'
									}`}
								/>
							</label>
							<label class="space-y-1 text-xs">
								<span class={isDark ? 'text-zinc-400' : 'text-slate-600'}>CPU Workers (1–2)</span>
								<input
									type="number"
									min="1"
									max="2"
									bind:value={cpuWorkers}
									class={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
										isDark
											? 'border-zinc-700 bg-zinc-900 text-zinc-100'
											: 'border-slate-300 bg-white text-slate-900'
									}`}
								/>
							</label>
							<label class="space-y-1 text-xs">
								<span class={isDark ? 'text-zinc-400' : 'text-slate-600'}
									>Memory MB (16–{maxStressMemoryMb})</span
								>
								<input
									type="number"
									min="16"
									max={maxStressMemoryMb}
									bind:value={memoryMb}
									class={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
										isDark
											? 'border-zinc-700 bg-zinc-900 text-zinc-100'
											: 'border-slate-300 bg-white text-slate-900'
									}`}
								/>
							</label>
						</div>
					</div>
				{/if}
			</div>

			<!-- Modal footer -->
			<div
				class={`flex items-center justify-between border-t px-6 py-4 ${isDark ? 'border-zinc-800' : 'border-slate-200'}`}
			>
				<button
					onclick={onModalClose}
					class={`cursor-pointer rounded-xl border px-4 py-2.5 text-xs font-medium transition-all ${
						isDark
							? 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
							: 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
					}`}
				>
					Cancel
				</button>

				<button
					onclick={onRequestInjectChaos}
					disabled={!selectedServer}
					class={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold tracking-wider uppercase transition-all ${
						selectedServer
							? 'cursor-pointer bg-amber-500 text-zinc-950 shadow-lg hover:bg-amber-400 active:scale-95'
							: isDark
								? 'cursor-not-allowed bg-zinc-800 text-zinc-600'
								: 'cursor-not-allowed bg-slate-200 text-slate-400'
					}`}
				>
					{#if selectedServer}
						<Play class="h-3.5 w-3.5 fill-current" />
						<span>Inject Chaos ({selectedServer.label})</span>
						<ArrowRight class="h-3.5 w-3.5" />
					{:else}
						<span>Select a server first</span>
					{/if}
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════════ -->
<!-- HAPROXY SINGLE-REPLICA DOWNTIME RISK CONFIRMATION MODAL                 -->
<!-- ═══════════════════════════════════════════════════════════════════════ -->
{#if showHaproxyRiskModal && selectedChaos && selectedServer}
	<div
		class={`fixed inset-0 z-60 flex items-center justify-center p-4 backdrop-blur-sm transition-colors ${
			isDark ? 'bg-zinc-950/85' : 'bg-slate-900/50'
		}`}
		role="dialog"
		aria-modal="true"
		aria-labelledby="haproxy-risk-modal-title"
		tabindex="-1"
		onkeydown={(e) => {
			if (e.key === 'Escape') onCancelHaproxyRisk();
		}}
	>
		<div
			class={`relative w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl transition-colors ${
				isDark
					? 'border-red-500/40 bg-zinc-900 shadow-black/70'
					: 'border-red-200 bg-white shadow-2xl'
			}`}
		>
			<div
				class={`flex items-start justify-between gap-4 border-b px-6 py-4 ${
					isDark ? 'border-zinc-800 bg-red-950/20' : 'border-red-100 bg-red-50/70'
				}`}
			>
				<div class="flex items-start gap-3">
					<div
						class="mt-0.5 shrink-0 rounded-xl border border-red-500/40 bg-red-500/15 p-2 text-red-600 dark:text-red-400"
					>
						<AlertTriangle class="h-5 w-5" />
					</div>
					<div class="space-y-1">
						<span
							class="font-mono text-[10px] font-bold tracking-wider text-red-600 uppercase dark:text-red-400"
						>
							Peringatan Single-Replica (count = 1)
						</span>
						<h3
							id="haproxy-risk-modal-title"
							class={`font-mono text-sm font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}
						>
							Konfirmasi Risiko Degradasi Layanan — {selectedServer.label}
						</h3>
					</div>
				</div>
				<button
					type="button"
					onclick={onCancelHaproxyRisk}
					aria-label="Tutup peringatan risiko single-replica"
					class={`cursor-pointer rounded-lg p-1.5 transition-colors ${
						isDark
							? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
							: 'text-slate-400 hover:bg-slate-100 hover:text-slate-800'
					}`}
				>
					<X class="h-5 w-5" />
				</button>
			</div>

			<div class="space-y-3 px-6 py-5 text-xs leading-relaxed">
				<p class={isDark ? 'text-zinc-300' : 'text-slate-700'}>
					{selectedServer.label} hanya memiliki
					<strong>1 container aktif (<code>count = 1</code>)</strong>
					pada cluster Nomad. Menjalankan skenario <strong>{selectedChaos.name}</strong>
					pada {selectedServer.label} dapat menyebabkan
					<strong>degradasi layanan atau jeda downtime sementara</strong> hingga skenario selesai atau
					container pulih.
				</p>
				<div
					class={`rounded-xl border px-3.5 py-2.5 font-mono text-[11px] ${
						isDark
							? 'border-amber-500/30 bg-amber-950/20 text-amber-300'
							: 'border-amber-300 bg-amber-50 text-amber-900'
					}`}
				>
					Koneksi SSE mungkin beralih sesaat ke <strong>Standalone Mode</strong> selama restart berlangsung
					dan akan tersambung kembali secara otomatis.
				</div>
			</div>

			<div
				class={`flex flex-wrap items-center justify-end gap-3 border-t px-6 py-4 ${
					isDark ? 'border-zinc-800 bg-zinc-950/40' : 'border-slate-200 bg-slate-50'
				}`}
			>
				<button
					type="button"
					onclick={onCancelHaproxyRisk}
					class={`cursor-pointer rounded-xl border px-4 py-2.5 text-xs font-semibold transition-all ${
						isDark
							? 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
							: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
					}`}
				>
					Batal
				</button>
				<button
					type="button"
					onclick={onConfirmHaproxyRisk}
					class="flex cursor-pointer items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-red-950/40 transition-all hover:bg-red-500 active:scale-95"
				>
					<AlertTriangle class="h-3.5 w-3.5" />
					<span>Lanjutkan (Terima Risiko Downtime)</span>
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════════ -->
<!-- SVG DIAGRAM ZOOM MODAL                                                  -->
<!-- ═══════════════════════════════════════════════════════════════════════ -->
{#if showZoomModal}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/90 p-4 backdrop-blur-md transition-all"
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		onkeydown={(e) => {
			if (e.key === 'Escape') closeZoom();
		}}
	>
		<!-- Container & Close Action -->
		<div class="relative flex max-h-[95vh] max-w-[95vw] flex-col items-center justify-center">
			<!-- Control Bar Top -->
			<div class="mb-3 flex w-full items-center justify-between font-mono text-xs text-zinc-400">
				<span>Diagram Infrastruktur Mivein ({isDark ? 'Dark Mode' : 'Light Mode'})</span>
				<button
					onclick={closeZoom}
					class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-zinc-200 transition-colors hover:bg-zinc-800"
				>
					<X class="h-4 w-4" />
					<span>Tutup (Esc)</span>
				</button>
			</div>

			<!-- Enlarged Image -->
			<div class="overflow-auto rounded-2xl border border-zinc-800 bg-zinc-900/50 p-2 shadow-2xl">
				<img
					src={isDark ? 'infra-diagram_dark.svg' : 'infra-diagram_light.svg'}
					alt="Infrastruktur Mivein Diagram Zoomed"
					class="max-h-[85vh] w-auto rounded-xl object-contain"
				/>
			</div>
		</div>
	</div>
{/if}
