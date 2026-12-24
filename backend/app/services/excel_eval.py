"""Pure-Python Excel formula evaluator, number formatter, theme color resolver,
and lossless XML `<v>` cached-value injector.

Ensures openpyxl-generated workbooks display every calculated cell immediately
both in iBot Lite's web preview AND in desktop Excel's Protected View (before
clicking "Enable Editing"), without mutating styles, formulas, or drawings.
"""

from __future__ import annotations

import colorsys
import io
import math
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from openpyxl.utils import column_index_from_string, get_column_letter

_CELL_REF_RE = re.compile(
    r"(?:(?:'([^']+)'|([A-Za-z0-9_.\-]+))!)?"
    r"\$?([A-Za-z]{1,3})\$?(\d+)"
)
_RANGE_REF_RE = re.compile(
    r"(?:(?:'([^']+)'|([A-Za-z0-9_.\-]+))!)?"
    r"\$?([A-Za-z]{1,3})\$?(\d+):\$?([A-Za-z]{1,3})\$?(\d+)"
)


class _FormulaError(Exception):
    def __init__(self, code: str = "#VALUE!"):
        super().__init__(code)
        self.code = code


def _to_number(val: Any) -> float:
    if val is None or val == "":
        return 0.0
    if isinstance(val, bool):
        return 1.0 if val else 0.0
    if isinstance(val, (int, float)):
        if math.isnan(val) or math.isinf(val):
            raise _FormulaError("#NUM!")
        return float(val)
    if isinstance(val, str):
        s = val.strip().replace(",", "")
        if not s:
            return 0.0
        if s.endswith("%"):
            try:
                return float(s[:-1]) / 100.0
            except ValueError:
                raise _FormulaError("#VALUE!")
        try:
            return float(s)
        except ValueError:
            raise _FormulaError("#VALUE!")
    raise _FormulaError("#VALUE!")


def _is_truthy(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return val != 0
    if isinstance(val, str):
        return val.strip().upper() not in ("", "FALSE", "0")
    return bool(val)


# Recursive-descent Excel formula parser
_TOKEN_RE = re.compile(
    r"""
    \s*(?:
        (?P<STRING>"(?:""|[^"])*")
        | (?P<RANGE>(?:'[^']+'|[A-Za-z0-9_.\-]+!)?\$?[A-Za-z]{1,3}\$?\d+:\$?[A-Za-z]{1,3}\$?\d+)
        | (?P<FUNC>[A-Za-z_][A-Za-z0-9_.]*(?=\s*\())
        | (?P<CELL>(?:'[^']+'!|[A-Za-z0-9_.\-]+!)?\$?[A-Za-z]{1,3}\$?\d+)
        | (?P<NUMBER>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?%?)
        | (?P<BOOL>\b(?:TRUE|FALSE)\b)
        | (?P<OP><=|>=|<>|[+\-*/^&=<>(),])
    )
    """,
    re.VERBOSE | re.IGNORECASE,
)


class ExcelEvaluator:
    """Evaluates Excel formulas across all worksheets in a workbook with memoization."""

    def __init__(self, wb_formulas: Any, wb_values: Any | None = None):
        self.wb_f = wb_formulas
        self.wb_v = wb_values
        self._cache: dict[tuple[str, int, int], Any] = {}
        self._visiting: set[tuple[str, int, int]] = set()
        self._sheet_lookup = {name.lower(): name for name in wb_formulas.sheetnames}

    def _resolve_sheet(self, name: str | None, default_sheet: str) -> str:
        if not name:
            return default_sheet
        if name in self.wb_f.sheetnames:
            return name
        return self._sheet_lookup.get(name.lower(), default_sheet)

    def get_value(self, sheet_name: str, row: int, col: int) -> Any:
        key = (sheet_name, row, col)
        if key in self._cache:
            return self._cache[key]
        if key in self._visiting:
            return 0.0

        ws_f = self.wb_f[sheet_name]
        raw_val = ws_f.cell(row=row, column=col).value

        # If not a formula, return literal value directly
        if not (isinstance(raw_val, str) and raw_val.startswith("=")):
            self._cache[key] = raw_val
            return raw_val

        # If cached value already exists in wb_v, prefer it
        if self.wb_v is not None and sheet_name in self.wb_v.sheetnames:
            cached_val = self.wb_v[sheet_name].cell(row=row, column=col).value
            if cached_val is not None:
                self._cache[key] = cached_val
                return cached_val

        self._visiting.add(key)
        try:
            result = self.eval_formula(raw_val, sheet_name)
        except _FormulaError as fe:
            result = fe.code
        except Exception:
            result = None
        finally:
            self._visiting.discard(key)

        self._cache[key] = result
        return result

    def _expand_range(self, token: str, default_sheet: str) -> list[Any]:
        m = _RANGE_REF_RE.fullmatch(token.strip())
        if not m:
            raise _FormulaError("#REF!")
        sh = self._resolve_sheet(m.group(1) or m.group(2), default_sheet)
        c1 = column_index_from_string(m.group(3).upper())
        r1 = int(m.group(4))
        c2 = column_index_from_string(m.group(5).upper())
        r2 = int(m.group(6))
        if r1 > r2:
            r1, r2 = r2, r1
        if c1 > c2:
            c1, c2 = c2, c1
        # Guard against unbounded full-column ranges
        ws = self.wb_f[sh]
        r2 = min(r2, max(ws.max_row or 1, r1))
        c2 = min(c2, max(ws.max_column or 1, c1))
        out: list[Any] = []
        for rr in range(r1, r2 + 1):
            for cc in range(c1, c2 + 1):
                out.append(self.get_value(sh, rr, cc))
        return out

    def _eval_cell_token(self, token: str, default_sheet: str) -> Any:
        m = _CELL_REF_RE.fullmatch(token.strip())
        if not m:
            raise _FormulaError("#NAME?")
        sh = self._resolve_sheet(m.group(1) or m.group(2), default_sheet)
        col = column_index_from_string(m.group(3).upper())
        row = int(m.group(4))
        return self.get_value(sh, row, col)

    def eval_formula(self, formula: str, default_sheet: str) -> Any:
        expr = formula.strip()
        if expr.startswith("="):
            expr = expr[1:].strip()
        if not expr:
            return ""

        tokens: list[tuple[str, str]] = []
        pos = 0
        n = len(expr)
        while pos < n:
            m = _TOKEN_RE.match(expr, pos)
            if not m:
                if expr[pos].isspace():
                    pos += 1
                    continue
                raise _FormulaError("#VALUE!")
            kind = m.lastgroup or ""
            val = m.group(kind)
            tokens.append((kind, val))
            pos = m.end()

        idx = 0

        def peek() -> tuple[str, str] | None:
            return tokens[idx] if idx < len(tokens) else None

        def consume() -> tuple[str, str]:
            nonlocal idx
            t = tokens[idx]
            idx += 1
            return t

        def parse_comparison() -> Any:
            left = parse_concat()
            while True:
                t = peek()
                if t and t[0] == "OP" and t[1] in ("=", "<>", "<", "<=", ">", ">="):
                    op = consume()[1]
                    right = parse_concat()
                    left = _compare(left, right, op)
                else:
                    break
            return left

        def parse_concat() -> Any:
            left = parse_add_sub()
            while True:
                t = peek()
                if t and t[0] == "OP" and t[1] == "&":
                    consume()
                    right = parse_add_sub()
                    left = f"{'' if left is None else left}{'' if right is None else right}"
                else:
                    break
            return left

        def parse_add_sub() -> Any:
            left = parse_mul_div()
            while True:
                t = peek()
                if t and t[0] == "OP" and t[1] in ("+", "-"):
                    op = consume()[1]
                    right = parse_mul_div()
                    a, b = _to_number(left), _to_number(right)
                    left = a + b if op == "+" else a - b
                else:
                    break
            return left

        def parse_mul_div() -> Any:
            left = parse_power()
            while True:
                t = peek()
                if t and t[0] == "OP" and t[1] in ("*", "/"):
                    op = consume()[1]
                    right = parse_power()
                    a, b = _to_number(left), _to_number(right)
                    if op == "*":
                        left = a * b
                    else:
                        if b == 0:
                            raise _FormulaError("#DIV/0!")
                        left = a / b
                else:
                    break
            return left

        def parse_power() -> Any:
            left = parse_unary()
            t = peek()
            if t and t[0] == "OP" and t[1] == "^":
                consume()
                right = parse_power()
                return _to_number(left) ** _to_number(right)
            return left

        def parse_unary() -> Any:
            t = peek()
            if t and t[0] == "OP" and t[1] in ("+", "-"):
                op = consume()[1]
                val = parse_unary()
                num = _to_number(val)
                return num if op == "+" else -num
            return parse_primary()

        def parse_primary() -> Any:
            nonlocal idx
            t = peek()
            if t is None:
                return 0.0
            kind, val = t
            if kind == "NUMBER":
                consume()
                if val.endswith("%"):
                    return float(val[:-1]) / 100.0
                return float(val)
            if kind == "STRING":
                consume()
                return val[1:-1].replace('""', '"')
            if kind == "BOOL":
                consume()
                return val.upper() == "TRUE"
            if kind == "RANGE":
                consume()
                return self._expand_range(val, default_sheet)
            if kind == "CELL":
                consume()
                return self._eval_cell_token(val, default_sheet)
            if kind == "FUNC":
                fname = consume()[1].upper()
                if peek() == ("OP", "("):
                    consume()
                # Lazy evaluation for IF and IFERROR so branch errors don't leak
                if fname == "IFERROR":
                    saved_idx = idx
                    try:
                        v1 = parse_comparison()
                        if isinstance(v1, str) and v1.startswith("#"):
                            raise _FormulaError(v1)
                    except _FormulaError:
                        # Skip to comma of first arg
                        idx = _skip_to_next_arg(tokens, saved_idx)
                        if peek() == ("OP", ","):
                            consume()
                            v2 = parse_comparison()
                        else:
                            v2 = ""
                        if peek() == ("OP", ")"):
                            consume()
                        return v2
                    # First arg succeeded — skip remaining args until matching ')'
                    if peek() == ("OP", ","):
                        consume()
                        idx = _skip_to_close_paren(tokens, idx)
                    if peek() == ("OP", ")"):
                        consume()
                    return v1

                if fname == "IF":
                    cond = _is_truthy(parse_comparison())
                    if peek() == ("OP", ","):
                        consume()
                    if cond:
                        res = parse_comparison()
                        if peek() == ("OP", ","):
                            consume()
                            idx = _skip_to_close_paren(tokens, idx)
                        if peek() == ("OP", ")"):
                            consume()
                        return res
                    else:
                        idx = _skip_to_next_arg(tokens, idx)
                        if peek() == ("OP", ","):
                            consume()
                            res = parse_comparison()
                        else:
                            res = False
                        if peek() == ("OP", ")"):
                            consume()
                        return res

                args: list[Any] = []
                if peek() != ("OP", ")"):
                    while True:
                        if peek() == ("OP", ","):
                            args.append(None)
                        else:
                            args.append(parse_comparison())
                        if peek() == ("OP", ","):
                            consume()
                            continue
                        break
                if peek() == ("OP", ")"):
                    consume()
                return _call_excel_func(fname, args)

            if kind == "OP" and val == "(":
                consume()
                v = parse_comparison()
                if peek() == ("OP", ")"):
                    consume()
                return v

            raise _FormulaError("#VALUE!")

        res = parse_comparison()
        if isinstance(res, list):
            return res[0] if res else 0.0
        return res


def _skip_to_next_arg(tokens: list[tuple[str, str]], start: int) -> int:
    depth = 0
    i = start
    while i < len(tokens):
        t = tokens[i]
        if t == ("OP", "("):
            depth += 1
        elif t == ("OP", ")"):
            if depth == 0:
                return i
            depth -= 1
        elif t == ("OP", ",") and depth == 0:
            return i
        i += 1
    return i


def _skip_to_close_paren(tokens: list[tuple[str, str]], start: int) -> int:
    depth = 0
    i = start
    while i < len(tokens):
        t = tokens[i]
        if t == ("OP", "("):
            depth += 1
        elif t == ("OP", ")"):
            if depth == 0:
                return i
            depth -= 1
        i += 1
    return i


def _compare(a: Any, b: Any, op: str) -> bool:
    try:
        na, nb = _to_number(a), _to_number(b)
        if op == "=":
            return abs(na - nb) < 1e-12
        if op == "<>":
            return abs(na - nb) >= 1e-12
        if op == "<":
            return na < nb
        if op == "<=":
            return na <= nb
        if op == ">":
            return na > nb
        if op == ">=":
            return na >= nb
    except _FormulaError:
        sa = str("" if a is None else a).lower()
        sb = str("" if b is None else b).lower()
        if op == "=":
            return sa == sb
        if op == "<>":
            return sa != sb
        if op == "<":
            return sa < sb
        if op == "<=":
            return sa <= sb
        if op == ">":
            return sa > sb
        if op == ">=":
            return sa >= sb
    return False


def _flatten_nums(args: list[Any]) -> list[float]:
    nums: list[float] = []
    for a in args:
        items = a if isinstance(a, list) else [a]
        for x in items:
            if isinstance(x, bool):
                continue
            if isinstance(x, (int, float)) and not (math.isnan(x) or math.isinf(x)):
                nums.append(float(x))
            elif isinstance(x, str):
                s = x.strip()
                if not s or s == "-" or s.startswith("#"):
                    continue
                try:
                    nums.append(float(s.replace(",", "")))
                except ValueError:
                    pass
    return nums


def _call_excel_func(name: str, args: list[Any]) -> Any:
    if name == "SUM":
        return sum(_flatten_nums(args))
    if name == "AVERAGE":
        nums = _flatten_nums(args)
        if not nums:
            raise _FormulaError("#DIV/0!")
        return sum(nums) / len(nums)
    if name == "MIN":
        nums = _flatten_nums(args)
        return min(nums) if nums else 0.0
    if name == "MAX":
        nums = _flatten_nums(args)
        return max(nums) if nums else 0.0
    if name == "COUNT":
        return float(len(_flatten_nums(args)))
    if name == "COUNTA":
        cnt = 0
        for a in args:
            for x in (a if isinstance(a, list) else [a]):
                if x is not None and str(x) != "":
                    cnt += 1
        return float(cnt)
    if name == "ABS":
        return abs(_to_number(args[0])) if args else 0.0
    if name == "ROUND":
        val = _to_number(args[0]) if args else 0.0
        digits = int(_to_number(args[1])) if len(args) > 1 else 0
        return round(val, digits)
    if name == "ROUNDUP":
        val = _to_number(args[0]) if args else 0.0
        digits = int(_to_number(args[1])) if len(args) > 1 else 0
        factor = 10 ** digits
        return (math.ceil(val * factor) if val >= 0 else math.floor(val * factor)) / factor
    if name == "ROUNDDOWN":
        val = _to_number(args[0]) if args else 0.0
        digits = int(_to_number(args[1])) if len(args) > 1 else 0
        factor = 10 ** digits
        return (math.floor(val * factor) if val >= 0 else math.ceil(val * factor)) / factor
    if name == "PRODUCT":
        nums = _flatten_nums(args)
        if not nums:
            return 0.0
        out = 1.0
        for v in nums:
            out *= v
        return out
    if name == "SUMPRODUCT":
        vecs = [a if isinstance(a, list) else [a] for a in args]
        if not vecs:
            return 0.0
        length = min(len(v) for v in vecs)
        total = 0.0
        for i in range(length):
            prod = 1.0
            for v in vecs:
                try:
                    prod *= _to_number(v[i])
                except _FormulaError:
                    prod = 0.0
            total += prod
        return total
    if name == "SUBTOTAL":
        fn_code = int(_to_number(args[0])) if args else 9
        rest = args[1:]
        if fn_code in (9, 109):
            return sum(_flatten_nums(rest))
        if fn_code in (1, 101):
            nums = _flatten_nums(rest)
            return sum(nums) / len(nums) if nums else 0.0
        if fn_code in (2, 102):
            return float(len(_flatten_nums(rest)))
        return sum(_flatten_nums(rest))
    if name == "AND":
        return all(_is_truthy(x) for a in args for x in (a if isinstance(a, list) else [a]))
    if name == "OR":
        return any(_is_truthy(x) for a in args for x in (a if isinstance(a, list) else [a]))
    if name == "NOT":
        return not _is_truthy(args[0]) if args else True
    if name in ("CONCAT", "CONCATENATE"):
        parts: list[str] = []
        for a in args:
            for x in (a if isinstance(a, list) else [a]):
                if x is not None:
                    parts.append(str(x))
        return "".join(parts)
    if name == "LEN":
        return float(len(str(args[0] or ""))) if args else 0.0
    if name == "TRIM":
        return " ".join(str(args[0] or "").split()) if args else ""
    if name == "UPPER":
        return str(args[0] or "").upper() if args else ""
    if name == "LOWER":
        return str(args[0] or "").lower() if args else ""
    raise _FormulaError("#NAME?")


# --- Excel Number Format Renderer ---

def format_excel_value(val: Any, number_format: str | None = None) -> str:
    """Format a Python value cleanly according to an Excel number_format string."""
    if val is None:
        return ""
    if isinstance(val, bool):
        return "TRUE" if val else "FALSE"
    if isinstance(val, str):
        return val
    if not isinstance(val, (int, float)):
        return str(val)
    if math.isnan(val) or math.isinf(val):
        return ""

    fmt = (number_format or "General").strip()
    if not fmt or fmt.lower() == "general":
        if isinstance(val, float) and val.is_integer():
            return str(int(val))
        if isinstance(val, float):
            return f"{val:.4f}".rstrip("0").rstrip(".")
        return str(val)

    # Pick positive / negative / zero section
    sections = fmt.split(";")
    sec = sections[0]
    is_neg = val < 0
    if is_neg and len(sections) > 1:
        sec = sections[1]
    elif val == 0 and len(sections) > 2:
        sec = sections[2]

    # Strip color/locale tags like [$$-45C], [Red], _), * , quotes
    has_dollar = "$" in sec
    has_euro = "€" in sec
    has_pound = "£" in sec
    has_yen = "¥" in sec
    currency = "$" if has_dollar else ("€" if has_euro else ("£" if has_pound else ("¥" if has_yen else "")))
    is_percent = "%" in sec

    # Check if zero section is literally "-"
    cleaned_sec = re.sub(r"\[[^\]]*\]", "", sec)
    cleaned_sec = re.sub(r"_.", "", cleaned_sec)
    cleaned_sec = cleaned_sec.replace("\\", "").replace('"', "").strip()
    if val == 0 and cleaned_sec in ("-", "- "):
        return "-"

    num = float(val) * (100.0 if is_percent else 1.0)
    abs_num = abs(num)

    # Count decimal places from the numeric pattern (0 or # after '.')
    dec_match = re.search(r"\.([0#]+)", cleaned_sec)
    decimals = len(dec_match.group(1)) if dec_match else 0
    use_comma = "," in cleaned_sec

    if use_comma:
        formatted = f"{abs_num:,.{decimals}f}"
    else:
        formatted = f"{abs_num:.{decimals}f}"

    if is_percent:
        formatted = f"{formatted}%"

    if currency:
        formatted = f"{currency}{formatted}"

    if is_neg:
        if "(" in sec and ")" in sec:
            return f"({formatted})"
        return f"-{formatted}"
    return formatted


# --- Excel Theme + Tint Color Resolver ---

_DEFAULT_OFFICE_THEME: list[str] = [
    "FFFFFF",  # 0: lt1
    "000000",  # 1: dk1
    "E7E6E6",  # 2: lt2
    "44546A",  # 3: dk2
    "4472C4",  # 4: accent1
    "ED7D31",  # 5: accent2
    "A5A5A5",  # 6: accent3
    "FFC000",  # 7: accent4
    "5B9BD5",  # 8: accent5
    "70AD47",  # 9: accent6
    "0563C1",  # 10: hlink
    "954F72",  # 11: folHlink
]

_THEME_SLOT_ORDER = [
    "lt1", "dk1", "lt2", "dk2",
    "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
]


def extract_theme_palette(raw_xlsx: bytes) -> list[str]:
    """Parse xl/theme/theme1.xml color scheme slots in OpenXML index order."""
    palette = list(_DEFAULT_OFFICE_THEME)
    try:
        with zipfile.ZipFile(io.BytesIO(raw_xlsx), "r") as zf:
            if "xl/theme/theme1.xml" not in zf.namelist():
                return palette
            root = ET.fromstring(zf.read("xl/theme/theme1.xml"))
            clr_scheme = None
            for el in root.iter():
                if el.tag.endswith("}clrScheme") or el.tag == "clrScheme":
                    clr_scheme = el
                    break
            if clr_scheme is None:
                return palette
            by_slot: dict[str, str] = {}
            for child in clr_scheme:
                slot = child.tag.split("}")[-1]
                for sub in child:
                    sub_name = sub.tag.split("}")[-1]
                    if sub_name == "srgbClr" and sub.attrib.get("val"):
                        by_slot[slot] = sub.attrib["val"].upper()[:6]
                    elif sub_name == "sysClr" and sub.attrib.get("lastClr"):
                        by_slot[slot] = sub.attrib["lastClr"].upper()[:6]
            for idx, slot in enumerate(_THEME_SLOT_ORDER):
                if slot in by_slot and len(by_slot[slot]) == 6:
                    palette[idx] = by_slot[slot]
    except Exception:
        pass
    return palette


def _apply_tint(hex6: str, tint: float) -> str:
    r = int(hex6[0:2], 16) / 255.0
    g = int(hex6[2:4], 16) / 255.0
    b = int(hex6[4:6], 16) / 255.0
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if tint < 0:
        l = l * (1.0 + tint)
    elif tint > 0:
        l = l * (1.0 - tint) + tint
    l = max(0.0, min(1.0, l))
    nr, ng, nb = colorsys.hls_to_rgb(h, l, s)
    return f"{int(round(nr * 255)):02X}{int(round(ng * 255)):02X}{int(round(nb * 255)):02X}"


def resolve_openpyxl_color(
    color_obj: Any,
    theme_palette: list[str],
    *,
    is_fill: bool = False,
) -> str | None:
    """Resolve RGB, Theme+Tint, or Indexed openpyxl Color objects into #RRGGBB."""
    if color_obj is None:
        return None
    ctype = getattr(color_obj, "type", None)
    tint = float(getattr(color_obj, "tint", 0.0) or 0.0)
    hex6: str | None = None

    if ctype == "rgb":
        rgb = getattr(color_obj, "rgb", None)
        if isinstance(rgb, str):
            s = rgb.strip()
            if len(s) == 8:
                if s[:2] == "00":
                    return None
                hex6 = s[2:].upper()
            elif len(s) == 6:
                hex6 = s.upper()
    elif ctype == "theme":
        theme_idx = getattr(color_obj, "theme", None)
        if isinstance(theme_idx, int) and 0 <= theme_idx < len(theme_palette):
            hex6 = theme_palette[theme_idx]
            if abs(tint) > 1e-4:
                hex6 = _apply_tint(hex6, tint)
    elif ctype == "indexed":
        idx_val = getattr(color_obj, "indexed", None)
        if idx_val == 64:
            return None
        from openpyxl.styles.colors import COLOR_INDEX

        if isinstance(idx_val, int) and 0 <= idx_val < len(COLOR_INDEX):
            raw = COLOR_INDEX[idx_val]
            if isinstance(raw, str) and len(raw) >= 6:
                hex6 = raw[-6:].upper()

    if not hex6 or len(hex6) != 6:
        return None
    if is_fill and hex6 == "FFFFFF":
        return None
    return f"#{hex6}"


# --- Lossless XML `<v>` Cached-Value Injector for Saved XLSX Files ---

_NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def populate_xlsx_cached_values(raw_xlsx: bytes) -> bytes:
    """Compute and inject `<v>` cached values for all formula cells inside an XLSX
    without modifying any styles, formulas, drawings, or images.

    This ensures both web preview AND desktop Excel's Protected View (before clicking
    "Enable Editing") display all calculated values immediately.
    """
    import warnings
    import openpyxl

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            wb_f = openpyxl.load_workbook(io.BytesIO(raw_xlsx), data_only=False)
            wb_v = openpyxl.load_workbook(io.BytesIO(raw_xlsx), data_only=True)
    except Exception:
        return raw_xlsx

    evaluator = ExcelEvaluator(wb_f, wb_v)
    computed_by_sheet: dict[str, dict[str, Any]] = {}
    any_computed = False

    for sname in wb_f.sheetnames:
        ws_f = wb_f[sname]
        ws_v = wb_v[sname] if sname in wb_v.sheetnames else None
        sheet_vals: dict[str, Any] = {}
        for row in ws_f.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith("="):
                    existing = ws_v[cell.coordinate].value if ws_v is not None else None
                    if existing is not None:
                        continue
                    val = evaluator.get_value(sname, cell.row, cell.column)
                    if val is not None:
                        sheet_vals[cell.coordinate] = val
                        any_computed = True
        if sheet_vals:
            computed_by_sheet[sname] = sheet_vals

    wb_f.close()
    wb_v.close()

    if not any_computed:
        return raw_xlsx

    # Map sheet name -> internal zip path via workbook.xml + workbook.xml.rels
    try:
        in_buf = io.BytesIO(raw_xlsx)
        out_buf = io.BytesIO()
        with zipfile.ZipFile(in_buf, "r") as zin:
            wb_xml = ET.fromstring(zin.read("xl/workbook.xml"))
            rels_xml = ET.fromstring(zin.read("xl/_rels/workbook.xml.rels"))
            rid_to_target: dict[str, str] = {}
            for rel in rels_xml:
                rid = rel.attrib.get("Id")
                target = rel.attrib.get("Target", "")
                if rid and target:
                    clean = target.lstrip("/")
                    if not clean.startswith("xl/"):
                        clean = f"xl/{clean}"
                    rid_to_target[rid] = clean

            path_to_vals: dict[str, dict[str, Any]] = {}
            for sh in wb_xml.iter(f"{{{_NS_MAIN}}}sheet"):
                sname = sh.attrib.get("name", "")
                rid = sh.attrib.get(f"{{{_NS_REL}}}id", "")
                if sname in computed_by_sheet and rid in rid_to_target:
                    path_to_vals[rid_to_target[rid]] = computed_by_sheet[sname]

            if not path_to_vals:
                return raw_xlsx

            with zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
                for info in zin.infolist():
                    data = zin.read(info.filename)
                    if info.filename in path_to_vals:
                        data = _inject_sheet_xml_values(data, path_to_vals[info.filename])
                    zout.writestr(info, data)
        return out_buf.getvalue()
    except Exception:
        return raw_xlsx


def _inject_sheet_xml_values(sheet_xml_bytes: bytes, coord_values: dict[str, Any]) -> bytes:
    """Inject `<v>` cached result elements after `<f>` inside matching `<c>` nodes."""
    text = sheet_xml_bytes.decode("utf-8")

    # Fast regex replacement on <c ... r="COORD" ...>...</c> preserves exact original namespaces & formatting
    cell_re = re.compile(r"(<c\b[^>]*\br=\"([A-Z]+\d+)\"[^>]*>)(.*?)(</c>)", re.DOTALL)

    def _replace_cell(m: re.Match[str]) -> str:
        open_tag, coord, inner, close_tag = m.group(1), m.group(2), m.group(3), m.group(4)
        if coord not in coord_values:
            return m.group(0)
        if "<f" not in inner:
            return m.group(0)
        # Skip if a non-empty cached <v>...</v> already exists
        existing_v = re.search(r"<v(?:\s[^>]*)?>([^<]+)</v>", inner)
        if existing_v and existing_v.group(1).strip():
            return m.group(0)

        val = coord_values[coord]
        if isinstance(val, bool):
            val_str = "1" if val else "0"
            t_attr = "b"
        elif isinstance(val, (int, float)):
            if math.isnan(val) or math.isinf(val):
                return m.group(0)
            val_str = repr(val) if isinstance(val, float) else str(val)
            t_attr = None
        elif isinstance(val, str):
            escaped = (
                val.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
            )
            val_str = escaped
            t_attr = "e" if val.startswith("#") else "str"
        else:
            return m.group(0)

        # Update or inject t="..." attribute on <c ...> for string/bool/error results
        new_open = open_tag
        if t_attr is not None:
            if re.search(r'\bt="[^"]*"', new_open):
                new_open = re.sub(r'\bt="[^"]*"', f't="{t_attr}"', new_open)
            else:
                new_open = new_open[:-1] + f' t="{t_attr}">'
        else:
            # Remove stale t="s" or t="str" on numeric formula result
            new_open = re.sub(r'\s+t="(?:s|str|inlineStr)"', "", new_open)

        # Replace empty <v></v> or <v/> if present, otherwise append <v>...</v>
        if re.search(r"<v(?:\s[^>]*)?/>|<v(?:\s[^>]*)?>\s*</v>", inner):
            new_inner = re.sub(
                r"<v(?:\s[^>]*)?/>|<v(?:\s[^>]*)?>\s*</v>",
                f"<v>{val_str}</v>",
                inner,
                count=1,
            )
        else:
            new_inner = f"{inner}<v>{val_str}</v>"

        return f"{new_open}{new_inner}{close_tag}"

    updated = cell_re.sub(_replace_cell, text)
    return updated.encode("utf-8")


def populate_zip_xlsx_cached_values(raw_zip: bytes) -> bytes:
    """Populate cached formula values for any `.xlsx`/`.xlsm` entries inside a ZIP archive."""
    try:
        in_buf = io.BytesIO(raw_zip)
        out_buf = io.BytesIO()
        with zipfile.ZipFile(in_buf, "r") as zin:
            has_xlsx = any(
                i.filename.lower().endswith((".xlsx", ".xlsm")) and not i.is_dir()
                for i in zin.infolist()
            )
            if not has_xlsx:
                return raw_zip
            with zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
                for info in zin.infolist():
                    data = zin.read(info.filename)
                    if info.filename.lower().endswith((".xlsx", ".xlsm")) and not info.is_dir():
                        data = populate_xlsx_cached_values(data)
                    zout.writestr(info, data)
        return out_buf.getvalue()
    except Exception:
        return raw_zip
