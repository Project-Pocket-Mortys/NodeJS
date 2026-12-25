<p align="center">
  <h1 align="center">Project Pocket Mortys</h1>
  <p align="center">
    Community-maintained backend server for Pocket Mortys
  </p>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/node.js-red?style=for-the-badge&amp;logo=nodedotjs" />
  <img src="https://img.shields.io/badge/license-GPLv3-blue?style=for-the-badge&amp;logo=github" />
</p>

---

## Overview

**Project Pocket Mortys** is an independent, community-maintained backend server implementation for **Pocket Mortys**.

The project aims to preserve and restore online functionality by providing an alternative backend infrastructure capable of handling the services required by the game client.

The project is continuously being developed, with additional gameplay systems and features being restored or implemented over time.

## Requirements

The server requires the following software:

* **Node.js**
* **MySQL or MariaDB**
* **Apache or Nginx**

Depending on your deployment environment, additional system configuration may be required for networking, reverse proxying, HTTPS, databases, or other server infrastructure.

## Installation

Clone or download the repository to a directory of your choice.

If you are installing the server manually, make sure `package.json` and `server.js` are present in the same directory.

From the project directory, run:

```bash
sudo apt-get update && sudo apt-get install -y npm && sudo npm install --prefix /var/pocket_mortys_nodejs && sudo npm install -g pm2
sudo apt-get install -y nginx && sudo tee /etc/nginx/sites-available/rat.game >/dev/null <<'EOF'
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name rat.game.bps-pmnet.com;

    ssl_certificate /etc/letsencrypt/live/rat.game.bps-pmnet.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/rat.game.bps-pmnet.com/privkey.pem;

    # Recommended SSL security parameters
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    # Route all incoming requests to the Node.js server
    location / {
        proxy_pass http://127.0.0.1:3000;

        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket support (essential for SSE / real-time connections)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        proxy_buffering off;
        proxy_cache off;

        proxy_read_timeout 900s;
        proxy_send_timeout 900s;
    }
}

# Catch HTTP traffic and force HTTPS redirection safely
server {
    listen 80;
    listen [::]:80;
    server_name rat.game.bps-pmnet.com;
    return 301 https://$host$request_uri;
}
EOF
sudo rm -f /etc/nginx/sites-enabled/default && sudo ln -sf /etc/nginx/sites-available/rat.game /etc/nginx/sites-enabled/rat.game && sudo nginx -t && sudo systemctl reload nginx
sudo apt-get install -y certbot python3-certbot-nginx && sudo systemctl stop nginx && sudo certbot certonly --standalone -d rat.game.bps-pmnet.com --non-interactive --agree-tos -m your-email@example.com
sudo nginx -t && sudo systemctl start nginx
sudo pm2 start /var/pocket_mortys_nodejs/official_game_server.js --name "official-morty-game-server" --node-args="--env-file=/var/pocket_mortys_nodejs/.env"
```

This will install the currently required Node.js dependencies.

Once the dependencies have been installed, configure the server and database connection according to your environment before starting the server.

## To Do
* IVs and EVs need work base stats etc..
* Need to work on levels of Wild Morty's based off level in party.
* Need to work on levels of Bot's based off player level.
* Need to work on catch rates based of HP etc..
* Need to work on dynamic Attack power vs wild morty
* Moving Mortys Event (fix morty spawning by sending it to the /SSE for the current player and battling)
* Battle friends
* PVP (XP calculated earned win or loss. Use Items as well.)
* Raid & other event Battles
* Fight Pit battles and scores (Battles & Update scores)
* Use Items
* Release Morties
* Blend morties, Buy more deck slots
* Challenges (Now just doesn't save to unique player.)
* When we change the positions of morties or decks or morties in decks we need to run room:user-modified
* Get the swap shop working again
* Rotate Events
* Rotate Morties in Gacha

## Contributing

Contributions are welcome.

- Submit a pull request (Code MUST be tested and confirmed working)
- Improve server stability and performance
- Enhance documentation
- Assist with protocol analysis and reverse engineering

## Legal Disclaimer

This project is **unofficial** and is **not affiliated with or endorsed by** Adult Swim, Turner Broadcasting, or the original Pocket Mortys developers.

All trademarks, service marks, and copyrighted assets belong to their respective owners. This repository does not distribute proprietary game assets.

This project is intended for educational, research, and preservation purposes.

## License & Attribution

This project is licensed under the **GNU General Public License v3.0 (GPLv3)**.

You are free to use, fork, clone, modify, and redistribute this project, provided that all applicable terms of the GPLv3 are followed.

Any modified, forked, or derivative version of this project that is distributed or made available to others must remain **open source** and must comply with the corresponding source-code and licensing requirements of the GPLv3. Source code for such versions must be made available in accordance with the GPLv3.

**Credit to the Project Pocket Mortys Team must remain clearly and visibly displayed to users. Attribution must not be removed, hidden, obscured, or altered in a way that prevents users from readily identifying the original project.**

The required attribution is:

**Project Pocket Mortys Team**
https://github.com/Project-Pocket-Mortys

This attribution should remain prominently visible in the software, documentation, website, application, or other user-facing interface where the project or a derivative work is used, as reasonably applicable.

Nothing in this notice limits the rights granted by the GPLv3. The complete terms governing the use, modification, and redistribution of this project are provided by the **GNU General Public License v3.0**.

---

<p align="center">
  <strong>Project Pocket Mortys</strong><br>
  Community-maintained server preservation project
</p>