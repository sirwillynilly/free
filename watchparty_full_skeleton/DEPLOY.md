# WatchParty Full Deployment Guide (Backend + LiveKit + Redis + Chrome Extension)

You now have a complete Scener-like stack.

---

# ✅ 1. Create a VPS
Use:
- DigitalOcean (recommended)
- Linode
- AWS Lightsail
- Google Cloud
- Local Linux server

Specs needed:
- 2 vCPU
- 2 GB RAM
- 20 GB Disk

---

# ✅ 2. Install Docker + Docker Compose

```bash
sudo apt update
sudo apt install docker.io docker-compose -y
sudo systemctl enable docker
sudo systemctl start docker
