Untuk server VM/LXC:
- Network Partition (Blackhole / Isolation): Menguji algoritma quorum Patroni (PostgreSQL) ketika salah satu node terisolasi, memastikan automatic failover dari Primary ke Replica berjalan tanpa split-brain.

- Disk I/O Stress: Menguji performa transmisi log pada Alloy serta efek sampingnya terhadap latensi write database PostgreSQL dan daya tampung ingestion rate pada VictoriaMetrics / VictoriaLogs.

- Disk Space Exhaustion: Menguji skenario saat disk penuh pada server Observer (VictoriaLogs/VictoriaMetrics) atau server Database (PostgreSQL WAL files) untuk memastikan peringatan dini (alerting) berfungsi.

- DNS Resolution Failure & Latency: Menguji alur automation (Ansible/Terraform/Drizzle/Github Runner) saat koneksi DNS internal terganggu.


---


Untuk Nomad, container podman:
- Container Kill: Menguji auto-healing cloudflared (2 konektor) serta skalabilitas elastis haproxy, pgbouncer, dan backend bun.
- Sudden OOM (Out Of Memory): Memastikan Nomad Autoscaler merespons dengan benar saat container Backend Bun atau PgBouncer terbentur memory limit.
- CPU & Memory Stress: Menguji metrik pemicu auto-scale pada Backend Bun dan PgBouncer sebelum alokasi Nomad kehabisan resource.
- Network Latency Injection (Delay): Menguji timeout, retry policy, dan circuit breaker pada komunikasi Backend Bun $\rightarrow$ Consul $\rightarrow$ PgBouncer.
- Packet Loss, Corruption & Duplication: Menguji bagaimana Consul Cluster (3 node) menangani flaky connection dan menjaga konsistensi state service discovery.
- DNS Resolution Failure & Latency: Memastikan Backend Bun dan Cloudflared dapat bertahan saat Consul DNS mengalami kegagalan resolve.

