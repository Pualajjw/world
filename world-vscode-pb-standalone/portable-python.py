# Loaded by the bundled 32-bit Python after the provider's own sitecustomize.
# The portable package supplies all runtime DLLs next to its PBL/PBD providers.
import os
from pypower import utils as _pb_utils

def _portable_pb_dll_dir(version=None):
    code = _pb_utils.normalize_pb_runtime_version(version)
    return os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        'runtime', 'pb{}'.format(code), 'bin')

_pb_utils.get_runtime_dll_dir = _portable_pb_dll_dir
