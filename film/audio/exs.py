"""Zone tables of Logic's sampler instruments (.exs): which part of the sample file is which note, velocity and group."""
import struct
def parse(path):
    d = open(path, 'rb').read(); i = 0; zones, groups, samples = [], [], []
    z = lambda b: b.split(b'\0')[0].decode('utf8', 'replace')
    while i + 84 <= len(d):
        typ = d[i + 3] & 0x0f; size = struct.unpack_from('<I', d, i + 4)[0]; name = z(d[i + 20:i + 84]); p = d[i:i + 84 + size]
        u = lambda o: struct.unpack_from('<I', p, o)[0] if o + 4 <= len(p) else 0
        s = lambda o: struct.unpack_from('b', p, o)[0] if o < len(p) else 0
        if typ == 1:
            zones.append(dict(name=name, opts=p[84], root=p[85], fine=s(86), pan=s(87), vol=s(88), lo=p[90], hi=p[91], vlo=p[93], vhi=p[94],
                              start=u(96), end=u(100), ls=u(104), le=u(108), coarse=s(164), group=struct.unpack_from('<i', p, 172)[0], sample=u(176)))
        elif typ == 2: groups.append(dict(name=name, raw=p[84:84 + 80]))
        elif typ == 3: samples.append(dict(name=name, off=u(84), length=u(88), rate=u(92), bits=u(96), file=z(p[420:676]), path=z(p[164:420])))
        i += 84 + size
    return zones, groups, samples
