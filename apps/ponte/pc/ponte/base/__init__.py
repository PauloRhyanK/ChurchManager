"""A Base da igreja (Alicerce, passo A).

Os dados que valem para todos os cultos, num lugar so, com revisao, autor em
cada mudanca, desfazer e copia em todo PC. No passo A a Base acompanha os
arquivos de hoje e ninguem le dela ainda (ver
docs/superpowers/specs/2026-12-20-ponte-alicerce-design.md).

Este arquivo nao importa `importar`, `copia` nem `conferir`: eles importam
daqui.
"""

from .catalogo import CATALOGO
from .loja import A_MAO, IMPORTACAO, Base, ErroDaBase

__all__ = ["A_MAO", "Base", "CATALOGO", "ErroDaBase", "IMPORTACAO"]
