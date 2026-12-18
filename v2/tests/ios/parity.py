"""Shared fictional data for the two signed-in simulator workflows."""
import time

description = 'Studio assistant'
lines = [
    'Can we compare the proofs on Friday?',
    'Yes. The studio is free from 10 to 11.',
    'What should I bring?',
    'Bring both proofs and a sheet of white card to compare the inks in daylight.',
]


def messages(scale=1):
    now = int(time.time())
    return [dict(role='assistant' if i % 2 else 'user', content=line, timestamp=(now - 120 + i * 20) * scale)
            for i, line in enumerate(lines)]
