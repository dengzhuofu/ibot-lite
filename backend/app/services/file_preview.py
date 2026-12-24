"""Multi-format file preview generator for iBot Lite's right-side preview panel.

Supports Excel (.xlsx/.xlsm), Word (.docx), ZIP/.skill archives (including
previewing individual files inside an archive), HTML/SVG, Markdown, CSV/TSV,
JSON, code/text, PDF, and images without heavy client-side office bundles.
"""

from __future__ import annotations

import base64
import io
import zipfile
from pathlib import Path
from typing import Any

HTML_EXTS = {"html", "htm"}
MARKDOWN_EXTS = {"md", "markdown", "mdx"}
EXCEL_EXTS = {"xlsx", "xlsm"}
CSV_EXTS = {"csv", "tsv"}
PDF_EXTS = {"pdf"}
DOCX_EXTS = {"docx"}
SVG_EXTS = {"svg"}
IMAGE_EXTS = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif"}
JSON_EXTS = {"json", "jsonc", "jsonl"}
ZIP_EXTS = {"zip", "skill"}
CODE_EXTS = {
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "pyw", "css", "scss", "less",
    "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "sql", "sh",
    "bash", "zsh", "ps1", "bat", "cmd", "java", "kt", "c", "h", "cpp", "cc",
    "hpp", "cs", "go", "rs", "rb", "php", "swift", "svelte", "vue", "graphql",
    "r", "lua", "pl",
}
TEXT_EXTS = {"txt", "log", "rtf"}

MAX_EXCEL_ROWS = 180
MAX_EXCEL_COLS = 36
MAX_TEXT_BYTES = 512 * 1024


def detect_category(filename: str, content_type: str = "") -> str:
    ext = Path(filename or "").suffix.lstrip(".").lower()
    mime = (content_type or "").split(";")[0].strip().lower()
    if ext in HTML_EXTS or mime == "text/html":
        return "html"
    if ext in MARKDOWN_EXTS or mime in ("text/markdown", "text/x-markdown"):
        return "markdown"
    if ext in EXCEL_EXTS or "spreadsheetml" in mime:
        return "excel"
    if ext in CSV_EXTS or mime in ("text/csv", "application/csv", "text/tab-separated-values"):
        return "csv"
    if ext in PDF_EXTS or mime == "application/pdf":
        return "pdf"
    if ext in DOCX_EXTS or "wordprocessingml" in mime:
        return "docx"
    if ext in SVG_EXTS or mime == "image/svg+xml":
        return "svg"
    if ext in IMAGE_EXTS or mime.startswith("image/"):
        return "image"
    if ext in ZIP_EXTS or mime in ("application/zip", "application/x-zip-compressed"):
        return "zip"
    if ext in JSON_EXTS or mime == "application/json":
        return "json"
    if ext in CODE_EXTS:
        return "code"
    if ext in TEXT_EXTS or mime.startswith("text/"):
        return "text"
    return "unsupported"


def _argb_to_css(rgb: Any) -> str | None:
    if not rgb or not isinstance(rgb, str):
        return None
    s = rgb.strip()
    if len(s) == 8:
        # ARGB: skip fully transparent or pure white/black default noise
        if s[:2] == "00":
            return None
        hex6 = s[2:]
    elif len(s) == 6:
        hex6 = s
    else:
        return None
    if hex6.upper() in ("000000", "FFFFFF"):
        return None
    return f"#{hex6}"


def _format_cell_value(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "TRUE" if val else "FALSE"
    if isinstance(val, float):
        if val.is_integer():
            return str(int(val))
        return f"{val:.4f}".rstrip("0").rstrip(".")
    return str(val)


def _border_css(side: Any, theme_palette: list[str]) -> str | None:
    if not side or not getattr(side, "style", None):
        return None
    style = str(side.style).lower()
    if style in ("none", ""):
        return None
    from app.services.excel_eval import resolve_openpyxl_color

    color = resolve_openpyxl_color(getattr(side, "color", None), theme_palette) or "#9ca3af"
    if style in ("medium", "thick", "mediumdashed", "mediumdashdot"):
        return f"2px solid {color}"
    if style == "double":
        return f"3px double {color}"
    if style in ("dashed", "dotted", "hair", "dashdot"):
        return f"1px dashed {color}"
    return f"1px solid {color}"


def _preview_excel_bytes(raw: bytes, filename: str, sheet: str | None = None) -> dict[str, Any]:
    import warnings
    import openpyxl
    from openpyxl.utils import get_column_letter
    from app.services.excel_eval import (
        ExcelEvaluator,
        extract_theme_palette,
        format_excel_value,
        resolve_openpyxl_color,
    )

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        wb_f = openpyxl.load_workbook(io.BytesIO(raw), data_only=False)
        wb_v = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)

    theme_palette = extract_theme_palette(raw)
    evaluator = ExcelEvaluator(wb_f, wb_v)

    sheet_names = list(wb_f.sheetnames)
    if not sheet_names:
        wb_f.close()
        wb_v.close()
        return {
            "kind": "excel",
            "category": "excel",
            "filename": filename,
            "sheet_names": [],
            "active_sheet": "",
            "rows": [],
            "col_count": 0,
            "col_widths": [],
            "row_heights": [],
            "total_rows": 0,
            "total_cols": 0,
            "truncated": False,
            "images": [],
        }

    active_name = sheet if sheet in sheet_names else sheet_names[0]
    ws = wb_f[active_name]

    # Build merge lookup: top-left -> (rowspan, colspan), covered -> skip
    merge_spans: dict[tuple[int, int], tuple[int, int]] = {}
    merge_covered: set[tuple[int, int]] = set()
    for rng in ws.merged_cells.ranges:
        min_col, min_row, max_col, max_row = rng.bounds
        if min_row > MAX_EXCEL_ROWS or min_col > MAX_EXCEL_COLS:
            continue
        r_span = min(max_row, MAX_EXCEL_ROWS) - min_row + 1
        c_span = min(max_col, MAX_EXCEL_COLS) - min_col + 1
        merge_spans[(min_row, min_col)] = (r_span, c_span)
        for rr in range(min_row, min(max_row, MAX_EXCEL_ROWS) + 1):
            for cc in range(min_col, min(max_col, MAX_EXCEL_COLS) + 1):
                if (rr, cc) != (min_row, min_col):
                    merge_covered.add((rr, cc))

    total_rows = ws.max_row or 0
    total_cols = ws.max_column or 0
    eff_rows = min(total_rows, MAX_EXCEL_ROWS)
    eff_cols = min(total_cols, MAX_EXCEL_COLS)

    # Extract embedded images and their exact worksheet anchor coordinates
    images_out: list[dict[str, Any]] = []
    max_img_row = 0
    max_img_col = 0
    try:
        for idx, img in enumerate(getattr(ws, "_images", [])[:12]):
            try:
                img_bytes = img._data()
                if not img_bytes or len(img_bytes) > 4 * 1024 * 1024:
                    continue
                fmt = (getattr(img, "format", None) or "png").lower()
                if fmt == "jpg":
                    fmt = "jpeg"
                b64 = base64.b64encode(img_bytes).decode("ascii")
                anc = getattr(img, "anchor", None)
                from_col = 0
                from_row = 0
                col_off_px = 0
                row_off_px = 0
                to_col: int | None = None
                to_row: int | None = None
                to_col_off_px = 0
                to_row_off_px = 0
                if anc is not None and hasattr(anc, "_from"):
                    f_anc = anc._from
                    from_col = int(getattr(f_anc, "col", 0) or 0)
                    from_row = int(getattr(f_anc, "row", 0) or 0)
                    col_off_px = round(int(getattr(f_anc, "colOff", 0) or 0) / 9525.0)
                    row_off_px = round(int(getattr(f_anc, "rowOff", 0) or 0) / 9525.0)
                    t_anc = getattr(anc, "to", None)
                    if t_anc is not None:
                        to_col = int(getattr(t_anc, "col", from_col) or from_col)
                        to_row = int(getattr(t_anc, "row", from_row) or from_row)
                        to_col_off_px = round(int(getattr(t_anc, "colOff", 0) or 0) / 9525.0)
                        to_row_off_px = round(int(getattr(t_anc, "rowOff", 0) or 0) / 9525.0)
                    max_img_row = max(max_img_row, (to_row if to_row is not None else from_row) + 1)
                    max_img_col = max(max_img_col, (to_col if to_col is not None else from_col) + 1)

                w_px = round(float(getattr(img, "width", 0) or 0))
                h_px = round(float(getattr(img, "height", 0) or 0))
                if anc is not None and hasattr(anc, "ext") and anc.ext is not None:
                    ext_cx = getattr(anc.ext, "cx", None)
                    ext_cy = getattr(anc.ext, "cy", None)
                    if ext_cx:
                        w_px = round(float(ext_cx) / 9525.0)
                    if ext_cy:
                        h_px = round(float(ext_cy) / 9525.0)

                images_out.append(
                    {
                        "name": f"Image {idx + 1}.{fmt}",
                        "data_url": f"data:image/{fmt};base64,{b64}",
                        "col": from_col,
                        "row": from_row,
                        "col_off": col_off_px,
                        "row_off": row_off_px,
                        "to_col": to_col,
                        "to_row": to_row,
                        "to_col_off": to_col_off_px,
                        "to_row_off": to_row_off_px,
                        "width": w_px,
                        "height": h_px,
                    }
                )
            except Exception:
                continue
    except Exception:
        pass

    # Trim trailing empty rows/cols inside preview window (keeping anchored image bounds)
    max_non_empty_r = min(max_img_row, eff_rows)
    max_non_empty_c = min(max_img_col, eff_cols)
    grid_vals: list[list[Any]] = []
    for r in range(1, eff_rows + 1):
        row_cells = []
        for c in range(1, eff_cols + 1):
            cell = ws.cell(row=r, column=c)
            raw_v = cell.value
            formula_str = raw_v if isinstance(raw_v, str) and raw_v.startswith("=") else None
            eval_val = evaluator.get_value(active_name, r, c) if formula_str else raw_v
            val_str = format_excel_value(eval_val, cell.number_format)
            bg = None
            try:
                if cell.fill and cell.fill.fill_type == "solid" and cell.fill.fgColor:
                    bg = resolve_openpyxl_color(cell.fill.fgColor, theme_palette, is_fill=True)
            except Exception:
                bg = None
            has_border = False
            try:
                bdr = cell.border
                if bdr and any(
                    getattr(getattr(bdr, side, None), "style", None)
                    for side in ("top", "right", "bottom", "left")
                ):
                    has_border = True
            except Exception:
                pass
            if val_str or bg or has_border or (r, c) in merge_spans:
                if r > max_non_empty_r:
                    max_non_empty_r = r
                if c > max_non_empty_c:
                    max_non_empty_c = c
            row_cells.append((cell, val_str, formula_str, bg))
        grid_vals.append(row_cells)

    final_rows = max(1, max_non_empty_r) if eff_rows > 0 else 0
    final_cols = max(1, max_non_empty_c) if eff_cols > 0 else 0

    # Extract authentic Excel column widths (px) & row heights (px)
    col_widths: list[int] = []
    for c_num in range(1, final_cols + 1):
        col_letter = get_column_letter(c_num)
        dim = ws.column_dimensions.get(col_letter)
        if dim is not None and getattr(dim, "hidden", False):
            col_widths.append(0)
        elif dim is not None and dim.width is not None and dim.width > 0:
            col_widths.append(max(24, min(320, round(float(dim.width) * 7.5 + 8))))
        else:
            col_widths.append(78)

    row_heights: list[int] = []
    for r_num in range(1, final_rows + 1):
        rdim = ws.row_dimensions.get(r_num)
        if rdim is not None and getattr(rdim, "hidden", False):
            row_heights.append(0)
        elif rdim is not None and rdim.height is not None and rdim.height > 0:
            row_heights.append(max(16, min(220, round(float(rdim.height) * 1.333))))
        else:
            row_heights.append(22)

    rows_out: list[list[dict[str, Any]]] = []
    for r_idx in range(final_rows):
        r_num = r_idx + 1
        row_out: list[dict[str, Any]] = []
        for c_idx in range(final_cols):
            c_num = c_idx + 1
            if (r_num, c_num) in merge_covered:
                continue
            cell, val_str, formula_str, bg = grid_vals[r_idx][c_idx]
            item: dict[str, Any] = {
                "c": c_num - 1,
                "v": val_str,
            }
            if formula_str:
                item["f"] = formula_str
            span = merge_spans.get((r_num, c_num))
            if span:
                if span[0] > 1:
                    item["rs"] = span[0]
                if span[1] > 1:
                    item["cs"] = span[1]
            if bg:
                item["bg"] = bg
            try:
                if cell.font:
                    if cell.font.bold:
                        item["b"] = True
                    if cell.font.italic:
                        item["it"] = True
                    fg = resolve_openpyxl_color(cell.font.color, theme_palette)
                    if fg and fg.upper() != "#000000":
                        item["fg"] = fg
                    elif bg:
                        # Auto-contrast dark fills if Excel theme font resolved as black/unspecified
                        r_ch = int(bg[1:3], 16)
                        g_ch = int(bg[3:5], 16)
                        b_ch = int(bg[5:7], 16)
                        lum = 0.299 * r_ch + 0.587 * g_ch + 0.114 * b_ch
                        if lum < 95:
                            item["fg"] = "#FFFFFF"
                    if cell.font.size and abs(float(cell.font.size) - 11.0) >= 1.5:
                        item["fs"] = max(9, min(24, round(float(cell.font.size) * 1.15)))
                if cell.alignment:
                    if cell.alignment.horizontal in ("center", "right", "left"):
                        item["a"] = cell.alignment.horizontal
                    if cell.alignment.vertical in ("top", "center", "bottom"):
                        item["va"] = cell.alignment.vertical
                    if cell.alignment.wrap_text:
                        item["w"] = True
                if cell.border:
                    bd: dict[str, str] = {}
                    for k_short, side_name in (("t", "top"), ("r", "right"), ("b", "bottom"), ("l", "left")):
                        css_b = _border_css(getattr(cell.border, side_name, None), theme_palette)
                        if css_b:
                            bd[k_short] = css_b
                    if bd:
                        item["bd"] = bd
            except Exception:
                pass
            row_out.append(item)
        rows_out.append(row_out)

    wb_f.close()
    wb_v.close()
    return {
        "kind": "excel",
        "category": "excel",
        "filename": filename,
        "sheet_names": sheet_names,
        "active_sheet": active_name,
        "rows": rows_out,
        "col_count": final_cols,
        "col_widths": col_widths,
        "row_heights": row_heights,
        "total_rows": total_rows,
        "total_cols": total_cols,
        "truncated": total_rows > MAX_EXCEL_ROWS or total_cols > MAX_EXCEL_COLS,
        "images": images_out,
    }


def _preview_docx_bytes(raw: bytes, filename: str) -> dict[str, Any]:
    from docx import Document
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = Document(io.BytesIO(raw))
    blocks: list[dict[str, Any]] = []
    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            p = Paragraph(child, doc)
            text = (p.text or "").strip()
            if not text:
                continue
            style_name = (p.style.name if p.style else "") or ""
            if style_name.lower().startswith("heading"):
                level = 2
                for ch in style_name:
                    if ch.isdigit():
                        level = max(1, min(4, int(ch)))
                        break
                blocks.append({"type": "heading", "level": level, "text": text})
            else:
                blocks.append({"type": "paragraph", "text": text})
        elif isinstance(child, CT_Tbl):
            tbl = Table(child, doc)
            t_rows: list[list[str]] = []
            for row in tbl.rows[:120]:
                t_rows.append([(c.text or "").strip() for c in row.cells[:20]])
            if t_rows:
                blocks.append({"type": "table", "rows": t_rows})
        if len(blocks) >= 400:
            break

    return {
        "kind": "docx",
        "category": "docx",
        "filename": filename,
        "blocks": blocks,
    }


def _preview_zip_bytes(
    raw: bytes,
    filename: str,
    sheet: str | None = None,
    inner_path: str | None = None,
) -> dict[str, Any]:
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        if inner_path:
            target = inner_path.lstrip("/")
            info = next((i for i in zf.infolist() if i.filename.lstrip("/") == target and not i.is_dir()), None)
            if info is None:
                raise FileNotFoundError(f"Entry '{inner_path}' not found in archive.")
            inner_bytes = zf.read(info)
            inner_name = Path(target).name or target
            result = build_bytes_preview(inner_bytes, inner_name, sheet=sheet)
            result["archive_filename"] = filename
            result["inner_path"] = target
            return result

        entries: list[dict[str, Any]] = []
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = info.filename.lstrip("/")
            if rel.startswith("__MACOSX/") or rel.endswith(".DS_Store"):
                continue
            cat = detect_category(rel)
            entries.append(
                {
                    "path": rel,
                    "name": Path(rel).name,
                    "size": info.file_size,
                    "category": cat,
                    "previewable": cat not in ("unsupported", "zip"),
                }
            )
        return {
            "kind": "zip",
            "category": "zip",
            "filename": filename,
            "entries": entries,
        }


def build_bytes_preview(
    raw: bytes,
    filename: str,
    *,
    content_type: str = "",
    sheet: str | None = None,
    inner_path: str | None = None,
    download_url: str = "",
) -> dict[str, Any]:
    category = detect_category(filename, content_type)
    size_bytes = len(raw)

    if category == "excel":
        res = _preview_excel_bytes(raw, filename, sheet=sheet)
        res["size_bytes"] = size_bytes
        return res

    if category == "docx":
        res = _preview_docx_bytes(raw, filename)
        res["size_bytes"] = size_bytes
        return res

    if category == "zip":
        res = _preview_zip_bytes(raw, filename, sheet=sheet, inner_path=inner_path)
        res.setdefault("size_bytes", size_bytes)
        return res

    if category in ("html", "markdown", "csv", "svg", "json", "code", "text"):
        truncated = len(raw) > MAX_TEXT_BYTES
        text_content = raw[:MAX_TEXT_BYTES].decode("utf-8", errors="replace")
        return {
            "kind": "text",
            "category": category,
            "filename": filename,
            "ext": Path(filename or "").suffix.lstrip(".").lower(),
            "content": text_content,
            "truncated": truncated,
            "size_bytes": size_bytes,
        }

    if category in ("pdf", "image"):
        # For files inside a ZIP archive (no direct download URL), embed base64 data URL
        if not download_url and size_bytes <= 8 * 1024 * 1024:
            mime = content_type or (
                "application/pdf"
                if category == "pdf"
                else f"image/{Path(filename).suffix.lstrip('.').lower() or 'png'}"
            )
            return {
                "kind": "binary",
                "category": category,
                "filename": filename,
                "content_type": mime,
                "size_bytes": size_bytes,
                "data_url": f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}",
            }
        return {
            "kind": "binary",
            "category": category,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": size_bytes,
            "download_url": download_url,
        }

    return {
        "kind": "unsupported",
        "category": "unsupported",
        "filename": filename,
        "content_type": content_type,
        "size_bytes": size_bytes,
        "download_url": download_url,
    }
