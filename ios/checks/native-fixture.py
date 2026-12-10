"""Stage real audio as if copied into the app's Files Inbox, without app hooks."""
import hashlib
import json
import math
from pathlib import Path
import struct
import sys
import wave

mode, location, *rest = sys.argv[1:]
if mode == 'stage':
    originals = []
    for name, frequency in [('Native integration tone A', 330), ('Native integration tone B', 440)]:
        relative = 'Documents/NativeMusic/Inbox/' + name + '.wav'
        source = Path(location) / relative
        source.parent.mkdir(parents=True, exist_ok=True)
        if source.exists():
            raise RuntimeError('Refusing to replace an existing Inbox file')
        rate = 22050
        samples = b''.join(struct.pack('<h', round(1800 * math.sin(i * 2 * math.pi * frequency / rate))) for i in range(rate * 30))
        with wave.open(str(source), 'wb') as audio:
            audio.setnchannels(1)
            audio.setsampwidth(2)
            audio.setframerate(rate)
            audio.writeframes(samples)
        originals.append({'relative': relative, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest()})
    Path(rest[0]).write_text(json.dumps({'originals': originals}))
    print('Staged two distinct original 30-second PCM WAV files in the app Files Inbox')
elif mode == 'verify':
    expected = json.loads(Path(location).read_text())
    assert len(expected['originals']) == 2
    for original in expected['originals']:
        source = Path(rest[0]) / original['relative']
        assert hashlib.sha256(source.read_bytes()).hexdigest() == original['sha256'], 'Inbox source changed'
    root = Path(rest[0]) / 'Documents/NativeMusic'
    assert json.loads((root / 'catalog.json').read_text()) == [], 'Native deletion was not persisted'
    assert not list(root.glob('*.wav')), 'The app-owned audio copy survived deletion'
    print('PASS native UI batch deletion removed both app copies; both Inbox source SHA256 values unchanged')
else:
    raise ValueError('Expected stage or verify')
