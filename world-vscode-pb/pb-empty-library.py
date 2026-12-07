# -*- coding: utf-8 -*-
"""Create only the private staging library; never open a real project/application."""
import os
import sys
from pypower import cfg, pyorca

version = int(sys.argv[1])
cfg.PBT_LIST = []
cfg.PBVM_VERSION = version
with pyorca.pb_pyorca(version) as orca:
    orca.create_library(os.path.abspath('draft.pbl'))
