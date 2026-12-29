import re
import string
from typing import Any

class TemplateRenderError(ValueError):
    """Raised on missing variables, unexpected variables, or malformed templates."""

class StrictTemplate(string.Template):
    delimiter = "$"

_TOKEN_RE = re.compile(r"\$\$|\$(?:([_a-zA-Z][_a-zA-Z0-9]*)|\{([_a-zA-Z][_a-zA-Z0-9]*)\})")

def extract_placeholders(template: str) -> set[str]:
    """Extracts named $var / ${var} placeholders while ignoring escaped $$ literals."""
    found: set[str] = set()
    for match in _TOKEN_RE.finditer(template):
        if match.group(0) == "$$":
            continue
        name = match.group(1) or match.group(2)
        if name:
            found.add(name)
    return found

def render_strict(template: str, variables: dict[str, Any], allow_extra: bool = False) -> str:
    """
    Renders a template with named $placeholders.
    Policy:
    - Missing variables raise TemplateRenderError.
    - Malformed placeholders (e.g., bare '$' or '${}') raise TemplateRenderError.
    - Escaped '$$' renders as a literal '$'.
    - Unexpected variables raise TemplateRenderError unless allow_extra=True.
    - Never re-scans substituted user data values for placeholders (avoids false positives on '$HOME').
    """
    if not template or not isinstance(template, str):
        raise TemplateRenderError("Template must be a non-empty string.")
    if not isinstance(variables, dict):
        raise TemplateRenderError("Template variables must be a mapping.")

    expected = extract_placeholders(template)
    provided = set(variables.keys())

    missing = sorted(expected - provided)
    if missing:
        raise TemplateRenderError(f"Missing required template variable(s): {', '.join(missing)}")

    if not allow_extra:
        unexpected = sorted(provided - expected)
        if unexpected:
            raise TemplateRenderError(f"Unexpected template variable(s): {', '.join(unexpected)}")

    try:
        # Validate template structure against sentinel values before substituting real values
        StrictTemplate(template).substitute({k: "" for k in expected})
        rendered = StrictTemplate(template).substitute({k: str(v) for k, v in variables.items()})
    except (KeyError, ValueError) as exc:
        raise TemplateRenderError(f"Malformed template or invalid placeholder: {exc}") from exc

    return rendered
