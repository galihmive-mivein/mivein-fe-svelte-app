
===============================
          cloudflare # cdn, pages, turnstile, access
===============================

frontend # svelte

===============================
          NOMAD
===============================

server cloudflared (2 container, auto heal) # 1 tunnel id, 2 connector

server haproxy (1 container, 1 scale bila mulai penuh atau down) # reverse proxy + load balancer

server pgbouncer (1 container, 1 scale bila mulai penuh atau down)

server backend bun (2 container active, 1 scale bila mulai penuh atau down):

server consul (3 container)

server nomad autoscaler (1 container)

===============================
          PROXMOX
===============================

server database (2 server, 1 primary, 1 replica read only):
postgresql
patroni
alloy

server observer (1 server):
Grafana, victoriametrics, victorialogs, tempo

server automation (1 server): # internal server
FastAPI(Python)
Github Actions runner (self host)
ansible, terraform, drizzle
