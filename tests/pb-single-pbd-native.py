# -*- coding: utf-8 -*-
"""Run with pbnpm-pbd's x86 Python. No GUI and no edits to any existing PB project."""
from __future__ import print_function
import hashlib
import io
import os
import runpy
import tempfile
from pypower import cfg, pyorca
from pypower.pbcore.pbutils import PBLBinaryParser

build = runpy.run_path(os.path.join(os.path.dirname(__file__), '../world-vscode-pb/pb-project.py'))['build_pbd']
cfg.PBVM_VERSION = 90
with tempfile.TemporaryDirectory(prefix='world-single-pbd-') as work:
    os.mkdir(os.path.join(work, 'shared'))
    app, lib, pbt = [os.path.join(work, p) for p in ['app.pbl', 'shared/extra.pbl', 'demo.pbt']]
    out = os.path.splitext(lib)[0] + '.pbd'
    with pyorca.pb_pyorca(90) as orca:
        orca.create_library(app, 'Application')
        orca.create_library(lib, 'Selected library')
        orca.set_library_list([app, lib])
        orca.set_current_application(app, 'demo')
        code = 'global type gf_test from function_object\nend type\nforward prototypes\nglobal function long gf_test ()\nend prototypes\nglobal function long gf_test ();return 7\nend function'
        assert not orca.import_and_compile_object(lib, 'gf_test', pyorca.PBORCA_FUNCTION, code)
    with io.open(pbt, 'w', encoding='gbk') as f:
        f.write('Save Format v3.0(19990112)\n@begin Projects\n@end;\nappname "demo";\napplib "app.pbl";\nLibList "shared/extra.pbl;app.pbl";\ntype "pb";\n')
    def digest(p):
        with open(p,'rb') as f:
            return hashlib.sha256(f.read()).digest()
    before = [digest(p) for p in [app, lib, pbt]]
    build(pbt, '90', lib, 'new')
    names = PBLBinaryParser.get_all_object_names_fast(out)
    assert 'gf_test.fun' in names, names
    with open(out,'wb') as f:
        f.write(b'existing')
    for guard in ['new','0:0']:
        try:
            build(pbt,'90',lib,guard)
        except (OSError, ValueError):
            pass
        else:
            raise AssertionError('Existing target was not protected')
        with open(out,'rb') as f:
            assert f.read() == b'existing'
    st=os.stat(out)
    build(pbt,'90',lib,str(st.st_size)+':'+str(st.st_mtime_ns))
    assert 'gf_test.fun' in PBLBinaryParser.get_all_object_names_fast(out)
    assert [digest(p) for p in [app,lib,pbt]] == before
    assert not os.path.exists(os.path.splitext(app)[0]+'.pbd')
    assert sorted(os.listdir(os.path.dirname(lib))) == ['extra.pbd','extra.pbl']
    print('PB9 ORCA: selected PBD contains gf_test.fun; other libraries unchanged; overwrite guards passed.')
