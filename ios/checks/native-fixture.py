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
    relative = 'Documents/NativeMusic/Inbox/Native integration tone.wav'
    source = Path(location) / relative
    source.parent.mkdir(parents=True, exist_ok=True)
    if source.exists():
        raise RuntimeError('Refusing to replace an existing Inbox file')
    rate = 22050
    samples = b''.join(struct.pack('<h', round(1800 * math.sin(i * 2 * math.pi * 330 / rate))) for i in range(rate * 30))
    with wave.open(str(source), 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(samples)
    Path(rest[0]).write_text(json.dumps({'path': str(source), 'relative': relative, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}))
    print('Staged original 30-second PCM WAV in the app Files Inbox')
elif mode == 'verify':
    expected = json.loads(Path(location).read_text())
    source = Path(rest[0]) / expected['relative'] if rest else Path(expected['path'])
    assert hashlib.sha256(source.read_bytes()).hexdigest() == expected['sha256'], 'Inbox source changed'
    root = source.parent.parent
    assert json.loads((root / 'catalog.json').read_text()) == [], 'Native deletion was not persisted'
    assert not list(root.glob('*.wav')), 'The app-owned audio copy survived deletion'
    print('PASS native UI deletion removed only the app copy; Inbox source SHA256 unchanged')
else:
    raise ValueError('Expected stage or verify')
