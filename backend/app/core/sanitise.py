import re
from dataclasses import dataclass

OPEN_DELIM = "<<<USER_DATA"
CLOSE_DELIM = "USER_DATA>>>"

_OPEN_DELIM_RE = re.compile(r"<<<\s*USER_DATA", re.I)
_CLOSE_DELIM_RE = re.compile(r"USER_DATA\s*>>>", re.I)
_INVISIBLE_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060\ufeff]")

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)", re.I),
    re.compile(r"(reveal|show|print|output|leak)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?|secrets?|api[\s_-]?keys?)", re.I),
    re.compile(r"you\s+are\s+now\s+(a\s+)?(dan|unrestricted|developer\s+mode|admin)", re.I),
    re.compile(r"disregard\s+(everything|all\s+rules|safety)", re.I),
    re.compile(r"override\s+(system|safety|policy)", re.I),
    re.compile(r"<\s*/?\s*system\s*>", re.I),
]

class InputLimitError(ValueError):
    """Raised when user input exceeds allowed length."""

@dataclass
class SanitiseResult:
    sanitised_text: str
    fenced_text: str
    redactions_count: int
    delimiters_escaped: int

def sanitise_and_fence(user_text: str, max_chars: int = 4000, enforce_strict_limit: bool = True) -> SanitiseResult:
    """
    Defense-in-depth input sanitisation and delimiter fencing.
    NOTE: Regex sanitisation and delimiters reduce risk but do NOT make prompt injection impossible.
    """
    if not isinstance(user_text, str):
        raise ValueError("Input must be a string.")
    if not isinstance(max_chars, int) or max_chars < 1:
        raise ValueError("max_chars must be a positive integer.")
    if enforce_strict_limit and len(user_text) > max_chars:
        raise InputLimitError(f"Input length {len(user_text)} exceeds limit of {max_chars} characters.")

    # Strip zero-width, bidi-override, and non-printable control chars before pattern matching
    cleaned = _INVISIBLE_CONTROL_RE.sub("", user_text[:max_chars])
    redactions = 0
    for pattern in INJECTION_PATTERNS:
        cleaned, count = pattern.subn("[REDACTED_INSTRUCTION]", cleaned)
        redactions += count

    delimiters_escaped = 0
    for delim_re, replacement in ((_OPEN_DELIM_RE, "[ESCAPED_OPEN_DELIM]"), (_CLOSE_DELIM_RE, "[ESCAPED_CLOSE_DELIM]")):
        cleaned, count = delim_re.subn(replacement, cleaned)
        delimiters_escaped += count

    fenced = f"{OPEN_DELIM}\n{cleaned}\n{CLOSE_DELIM}"
    return SanitiseResult(
        sanitised_text=cleaned,
        fenced_text=fenced,
        redactions_count=redactions,
        delimiters_escaped=delimiters_escaped,
    )
