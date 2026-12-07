# -*- coding: utf-8 -*-
"""Run with the shipped x86 Python 3.4. All writes go to a fresh test registry key."""
import ctypes
import os
import runpy
import tempfile
from contextlib import contextmanager
import uuid
import winreg
from urllib.parse import quote_from_bytes


mod = runpy.run_path(os.path.join(os.path.dirname(__file__), '..', 'world-vscode-pb', 'pb80-ide.py'))
globals_ = mod['clean_recents'].__globals__


def url(path):
    return 'workspace:///' + quote_from_bytes(path.replace(':', '|', 1).replace('\\', '/').encode('mbcs'), safe='|/') + '?action=open&entry'


@contextmanager
def fixture():
    sub = r'Software\WorldPB8-MRU-test-' + uuid.uuid4().hex
    previous = globals_['PB8_RECENTS']
    try:
        globals_['PB8_RECENTS'] = sub
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, sub) as key, tempfile.TemporaryDirectory() as root:
            yield Registry(key, root)
    finally:
        globals_['PB8_RECENTS'] = previous
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, sub)


class Registry:
    def __init__(self, key, root):
        self.key, self.root = key, root
        self.pbw = os.path.join(root, 'world-pb8-z2_234ab', 'WorldPB8_aa0123456789.pbw')
        self.set('metadata', 'not a slot')

    def set(self, name, value):
        winreg.SetValueEx(self.key, name, 0, winreg.REG_SZ, value)

    def seed(self, order, values):
        for slot, value in zip(order, values):
            self.set(slot, value)
        self.set('MRUList', order)

    def entries(self):
        order, slots = mod['read_recents'](self.key)
        assert winreg.QueryValueEx(self.key, 'metadata')[0] == 'not a slot'
        return [slots[s] for s in order]

    def clean(self, *args):
        return mod['clean_recents'](self.root, *args)

def test_old_generated_only_and_live_peer(r):
    real = [url(os.path.join(r.root, 'test.pbw')),
            url(os.path.join(os.path.dirname(r.root), 'world-pb8-z2_234ab', os.path.basename(r.pbw))),
            url(r.pbw.replace('aa0123456789', 'custom')), 'workspace:///E|/%d3%ae/example.pbw?action=open&entry']
    peer = r.pbw.replace('aa0123456789', '123456789abc')
    os.mkdir(os.path.dirname(peer))
    with open(peer, 'wb'):
        pass
    r.seed('520341', [real[0], url(r.pbw), url(peer)] + real[1:])
    assert r.clean() == real[:1] + [url(peer)] + real[1:]
    assert r.entries() == r.clean()

def test_full_list_keeps_order_and_evicted_entry(r):
    saved = ['real{}'.format(i) for i in range(8)]
    order = '75043216'
    r.seed(order, saved)
    before = r.clean()
    r.seed(order[-1] + order[:-1], [url(r.pbw)] + saved[:-1])
    assert r.clean(r.pbw, before) == saved
    assert mod['read_recents'](r.key)[0] == order
    # Another IDE opened a new project during the run. The private IDE writes
    # its PBW again on exit. Never restore the whole pre-launch snapshot.
    r.seed(order, ['new', url(r.pbw)] + saved[:6])
    r.clean(r.pbw, before)
    assert r.entries() == ['new'] + saved[:7]
    assert r.clean(r.pbw, before) == r.entries()

def test_empty_or_already_cleared(r):
    r.seed('0', [url(r.pbw)])
    r.clean(r.pbw)
    assert r.entries() == []
    r.clean(r.pbw, ['not to restore'])
    assert r.entries() == []

def test_malformed_list_is_not_rewritten(r):
    r.seed('0', [url(r.pbw)])
    r.set('MRUList', '10')  # missing slot 1
    r.clean()
    assert winreg.QueryValueEx(r.key, '0')[0] == url(r.pbw)
    assert winreg.QueryValueEx(r.key, 'MRUList')[0] == '10'

def test_conflict_and_failed_write_leave_values_intact(r):
    r.seed('01', [url(r.pbw), 'real'])
    expected = mod['read_recents'](r.key)
    r.set('1', 'new')  # live state no longer matches expected
    assert not mod['write_recents'](expected, [('0', 'stale')])
    current = mod['read_recents'](r.key)
    delete = winreg.DeleteValue
    def deny(*args):
        raise ctypes.WinError(5)
    try:
        winreg.DeleteValue = deny
        try:
            mod['write_recents'](current, [('1', 'new')])
        except OSError as error:
            assert error.winerror == 5
        else:
            raise AssertionError('expected write to fail')
    finally:
        winreg.DeleteValue = delete
    assert mod['read_recents'](r.key) == current
    assert r.entries() == [url(r.pbw), 'new']


if __name__ == '__main__':
    for test in (test_old_generated_only_and_live_peer, test_full_list_keeps_order_and_evicted_entry,
                 test_empty_or_already_cleared, test_malformed_list_is_not_rewritten, test_conflict_and_failed_write_leave_values_intact):
        with fixture() as registry:
            test(registry)
            print('PASS', test.__name__)
