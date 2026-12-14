#!/bin/bash
set -eu
id novcic-deploy >/dev/null 2>&1 || useradd -m -s /bin/sh novcic-deploy
install -m 755 release.sh /usr/local/sbin/novcic-release
install -d -m 700 -o novcic-deploy /home/novcic-deploy/.ssh
printf 'restrict,command="sudo -n /usr/local/sbin/novcic-release" %s\n' "$(cat deploy_key.pub)" > /home/novcic-deploy/.ssh/authorized_keys
chmod 600 /home/novcic-deploy/.ssh/authorized_keys
chown novcic-deploy /home/novcic-deploy/.ssh/authorized_keys
echo 'novcic-deploy ALL=(root) NOPASSWD: /usr/local/sbin/novcic-release ""' > novcic-sudoers
visudo -cf novcic-sudoers
install -m 440 novcic-sudoers /etc/sudoers.d/novcic-release
install -m 644 novcic.conf /etc/nginx/sites-enabled/novcic.conf
nginx -t && systemctl reload nginx
