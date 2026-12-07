"""Tests of the host-side allowlist and scheduling, without systemd/Docker side effects."""
import runpy
import unittest
from pathlib import Path
from types import SimpleNamespace

dispatch = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'liunx/power/controller.py'))['dispatch']
container = 'a' * 64


class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.calls = []

    def execute(self, args):
        self.calls.append(args)
        return SimpleNamespace(returncode=0, stdout='true ' + container + '\n')

    def test_probe_never_schedules(self):
        self.assertEqual(dispatch(b'WORLD-POWER/1 probe\n', 'docker', 'dsh', self.execute), 'READY')
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][:3], ['/usr/bin/docker', 'container', 'inspect'])

    def test_only_configured_target_and_known_verbs(self):
        for request, driver, name in [(b'WORLD-POWER/1 restart other\n', 'docker', 'dsh'),
                                      (b'WORLD-POWER/1 shutdown\n', 'systemd', 'reboot.target'),
                                      (b'WORLD-POWER/1 restart\n', 'docker', '--help')]:
            self.assertEqual(dispatch(request, driver, name, self.execute), 'DENIED')
        self.assertFalse(self.calls)
        for op, verb in [('shutdown', 'stop'), ('restart', 'restart')]:
            for driver, name, expected in [('docker', 'dsh', ['/usr/bin/docker', 'container', verb, container]),
                                            ('systemd', 'dsh-web.service', ['/usr/bin/systemctl', verb, 'dsh-web.service'])]:
                self.assertEqual(dispatch(('WORLD-POWER/1 ' + op + '\n').encode(), driver, name, self.execute), 'QUEUED')
                schedule = self.calls[-1]
                self.assertEqual(schedule[0], '/usr/bin/systemd-run')
                self.assertIn('--timer-property=RemainAfterElapse=no', schedule)
                self.assertEqual(schedule[schedule.index('--') + 1:], expected)

    def test_schedule_must_be_accepted(self):
        for active, expected in [(0, 'BUSY'), (3, 'UNAVAILABLE')]:
            def fail(args):
                result = self.execute(args)
                if args[0].endswith('/systemd-run'):
                    result.returncode = 1
                if args[-1].endswith('.timer'):
                    result.returncode = active
                return result
            self.assertEqual(dispatch(b'WORLD-POWER/1 restart\n', 'docker', 'dsh', fail), expected)

    def test_inactive_target(self):
        def stopped(args):
            self.calls.append(args)
            return SimpleNamespace(returncode=0, stdout='false ' + container)
        self.assertEqual(dispatch(b'WORLD-POWER/1 shutdown\n', 'docker', 'dsh', stopped), 'UNAVAILABLE')
        self.assertEqual(len(self.calls), 1)


if __name__ == '__main__':
    unittest.main()
