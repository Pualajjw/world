"""Socket-activated on the systemd host, outside DSH. No arguments from the browser."""
import os
import re
import subprocess
import sys

PENDING = 'world-dsh-power-pending'


def run(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=2, check=False, text=True)


def dispatch(line, driver, target, execute=run):
    actions = {b'WORLD-POWER/1 probe\n': 'probe', b'WORLD-POWER/1 shutdown\n': 'stop',
               b'WORLD-POWER/1 restart\n': 'restart'}
    action = actions.get(line)
    if not action or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}', target):
        return 'DENIED'
    # Both values come from a root-owned EnvironmentFile, not from the request.
    if driver == 'docker':
        info = execute(['/usr/bin/docker', 'container', 'inspect', '--format', '{{.State.Running}} {{.Id}}', target])
        match = re.fullmatch(r'true ([a-f0-9]{64})', info.stdout.strip())
        if info.returncode or not match:
            return 'UNAVAILABLE'
        # Pin this instance: a name reused after the probe must not stop a replacement container.
        command = ['/usr/bin/docker', 'container', action, match[1]]
    elif driver == 'systemd' and target.endswith('.service'):
        if execute(['/usr/bin/systemctl', 'is-active', '--quiet', target]).returncode:
            return 'UNAVAILABLE'
        command = ['/usr/bin/systemctl', action, target]
    else:
        return 'DENIED'
    if action == 'probe':
        return 'READY'
    # Only acknowledge after the host manager accepts a timer. One outstanding action,
    # independent of DSH's lifetime; stop remains stopped even with Docker restart: always.
    result = execute(['/usr/bin/systemd-run', '--quiet', '--collect', '--unit=' + PENDING,
                      '--on-active=2s', '--timer-property=AccuracySec=100ms',
                      '--timer-property=RemainAfterElapse=no', '--', *command])
    if result.returncode == 0:
        return 'QUEUED'
    if execute(['/usr/bin/systemctl', 'is-active', '--quiet', PENDING + '.timer']).returncode == 0:
        return 'BUSY'
    return 'UNAVAILABLE'


if __name__ == '__main__':
    try:
        reply = dispatch(sys.stdin.buffer.readline(32), os.environ.get('WORLD_POWER_DRIVER', ''),
                         os.environ.get('WORLD_POWER_TARGET', ''))
    except (OSError, subprocess.TimeoutExpired):
        reply = 'UNAVAILABLE'
    print(reply, flush=True)
