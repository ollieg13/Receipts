"""Reads any part of an audio file through macOS AudioToolbox, so the large sample files are never unpacked to disk."""
import ctypes as C
import numpy as np
AT = C.CDLL('/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox')
CF = C.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')

class ASBD(C.Structure):
    _fields_ = [('rate', C.c_double), ('fmt', C.c_uint32), ('flags', C.c_uint32), ('bpp', C.c_uint32), ('fpp', C.c_uint32),
                ('bpf', C.c_uint32), ('ch', C.c_uint32), ('bits', C.c_uint32), ('res', C.c_uint32)]
class Buf(C.Structure):
    _fields_ = [('ch', C.c_uint32), ('size', C.c_uint32), ('data', C.c_void_p)]
class BufList(C.Structure):
    _fields_ = [('n', C.c_uint32), ('b', Buf * 1)]

CF.CFURLCreateFromFileSystemRepresentation.restype = C.c_void_p
CF.CFURLCreateFromFileSystemRepresentation.argtypes = [C.c_void_p, C.c_char_p, C.c_long, C.c_bool]
CF.CFRelease.argtypes = [C.c_void_p]
AT.ExtAudioFileOpenURL.argtypes = [C.c_void_p, C.POINTER(C.c_void_p)]
AT.ExtAudioFileGetProperty.argtypes = [C.c_void_p, C.c_uint32, C.POINTER(C.c_uint32), C.c_void_p]
AT.ExtAudioFileSetProperty.argtypes = [C.c_void_p, C.c_uint32, C.c_uint32, C.c_void_p]
AT.ExtAudioFileSeek.argtypes = [C.c_void_p, C.c_int64]
AT.ExtAudioFileRead.argtypes = [C.c_void_p, C.POINTER(C.c_uint32), C.POINTER(BufList)]
AT.ExtAudioFileDispose.argtypes = [C.c_void_p]
cc = lambda s: int.from_bytes(s.encode(), 'big')

def read(path, start=0, n=None):
    """-> (float32 array [frames, 2], rate). start and n in frames of the file."""
    p = path.encode()
    url = CF.CFURLCreateFromFileSystemRepresentation(None, p, len(p), False)
    f = C.c_void_p()
    e = AT.ExtAudioFileOpenURL(url, C.byref(f)); CF.CFRelease(url)
    if e: raise IOError(f'{path}: {e}')
    try:
        a = ASBD(); sz = C.c_uint32(C.sizeof(a))
        AT.ExtAudioFileGetProperty(f, cc('ffmt'), C.byref(sz), C.byref(a))
        L = C.c_int64(); sz = C.c_uint32(8)
        AT.ExtAudioFileGetProperty(f, cc('#frm'), C.byref(sz), C.byref(L))
        rate, ch = a.rate, a.ch
        out = ASBD(rate, cc('lpcm'), 1 | 8, 4 * ch, 1, 4 * ch, ch, 32, 0)
        e = AT.ExtAudioFileSetProperty(f, cc('cfmt'), C.sizeof(out), C.byref(out))
        if e: raise IOError(f'format {path}: {e}')
        if n is None: n = L.value - start
        n = int(min(n, L.value - start))
        if start: AT.ExtAudioFileSeek(f, int(start))
        x = np.zeros((n, ch), np.float32); got = 0
        while got < n:
            k = C.c_uint32(min(65536, n - got)); bl = BufList(); bl.n = 1
            bl.b[0].ch = ch; bl.b[0].size = k.value * 4 * ch; bl.b[0].data = x.ctypes.data + got * 4 * ch
            e = AT.ExtAudioFileRead(f, C.byref(k), C.byref(bl))
            if e: raise IOError(f'read {path}: {e}')
            if not k.value: break
            got += k.value
        x = x[:got]
        return (np.repeat(x, 2, 1) if ch == 1 else x[:, :2]), rate
    finally:
        AT.ExtAudioFileDispose(f)
