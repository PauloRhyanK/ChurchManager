"""Reativar os dispositivos do OBS sem OBS: python _testar_obs_dispositivos.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import obs_dispositivos as od
class C:
    def __init__(s): s.log=[]; s.conf={"Câmera":{"video_device_id":"BM:abc"},"Mesa de Som":{"device_id":"{x}"},"Mic/Aux":{"device_id":""}}
    def pedir(s,t,d=None):
        s.log.append((t,d))
        if t=="GetInputList": return {"inputs":[{"inputName":"Câmera","inputKind":"dshow_input","unversionedInputKind":"dshow_input"},{"inputName":"Mesa de Som","inputKind":"wasapi_input_capture"},{"inputName":"Mic/Aux","inputKind":"wasapi_input_capture"},{"inputName":"Texto","inputKind":"text_gdiplus_v2","unversionedInputKind":"text_gdiplus"}]}
        if t=="GetInputSettings": return {"inputSettings":s.conf[d["inputName"]]}
        if t=="SetInputSettings": s.conf[d["inputName"]].update(d["inputSettings"]); return {}
c=C(); r=od.reativar(c, dormir=lambda x:None)
print(r); print([x for x in c.log if x[0]=="SetInputSettings"])
assert c.conf["Câmera"]["video_device_id"]=="BM:abc" and r[0]["ok"] and r[1]["ok"] and len(r)==2
print("OK")
print("FALHAS: 0")
