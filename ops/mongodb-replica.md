# Development MongoDB transactions

The existing data directory is retained. An additive supervisor override enables a single-node replica set named `maximumos-dev`; this is development infrastructure, not high availability. No collections are dropped.

Local override at `/etc/supervisor/conf.d/zz-maximumos-mongodb.conf`:
```
[program:mongodb]
command=/etc/supervisor/emergent-env-exec /usr/bin/mongod --bind_ip localhost --replSet maximumos-dev
```
Apply with `sudo supervisorctl reread && sudo supervisorctl update mongodb` and then `python ops/init_replica.py` from /app. The script uses the configured connection and existing port. The application startup requires transaction support and fails closed if it is missing. New deployments need a managed replica-set MongoDB connection in MONGO_URL; do not deploy this single-node development setup as production high availability.