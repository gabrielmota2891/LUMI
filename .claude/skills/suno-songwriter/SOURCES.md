# Sources

| Part | Origin | Commit | License |
| --- | --- | --- | --- |
| `SKILL.md`, `references/` | https://github.com/regiellis/suno-songwriter-agent-skill | 83f995d231ac28209d95df74bc56eea840f43eb1 | MIT, `LICENSE` |
| `scripts/count_syllables_es.py` | https://github.com/Vocaler-AI/music-skills | fd7f2ee0611f185178556ea31479ae18be75b48b | MIT, `scripts/LICENSE-count_syllables_es` |

Local changes:

- `SKILL.md`: added the Spanish Lyrics section; index renumbered.
- `references/evals.md` (the author's test suite) left out, with its two index rows.
- `count_syllables_es.py`: no sinalefa after a final y (`estoy aquí`) or before hie-, hue-, hui- (`la huella`); "y" between vowels opens the next syllable (`guitarra y el`); `qu` and `gu` no longer split in the printout.
