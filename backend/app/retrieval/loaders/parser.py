"""Document loaders supporting PDF, Word, Excel, PowerPoint, Markdown, CSV, JSON, and plain text."""

from __future__ import annotations

import io
from pathlib import Path


def extract_text_from_bytes(filename: str, raw: bytes) -> str:
    """Extract clean plain text from common enterprise document formats."""
    ext = Path(filename).suffix.lower()

    if ext in {".txt", ".md", ".markdown", ".csv", ".json", ".yaml", ".yml", ".xml", ".html", ".log", ".py", ".ts", ".js", ".sql"}:
        for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")

    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            if txt:
                pages.append(f"--- Page {idx} ---\n{txt}")
        return "\n\n".join(pages)

    if ext == ".docx":
        import docx

        doc = docx.Document(io.BytesIO(raw))
        blocks: list[str] = []
        for para in doc.paragraphs:
            if para.text.strip():
                blocks.append(para.text.strip())
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                if any(cells):
                    blocks.append(" | ".join(cells))
        return "\n".join(blocks)

    if ext in {".xlsx", ".xlsm"}:
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
        sheets: list[str] = []
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            lines = [f"## Sheet: {sheet_name}"]
            for row in ws.iter_rows(values_only=True):
                vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                if vals:
                    lines.append(" | ".join(vals))
            if len(lines) > 1:
                sheets.append("\n".join(lines))
        wb.close()
        return "\n\n".join(sheets)

    if ext == ".pptx":
        from pptx import Presentation

        prs = Presentation(io.BytesIO(raw))
        slides: list[str] = []
        for idx, slide in enumerate(prs.slides, start=1):
            lines = [f"--- Slide {idx} ---"]
            for shape in slide.shapes:
                if hasattr(shape, "text") and shape.text and shape.text.strip():
                    lines.append(shape.text.strip())
            if len(lines) > 1:
                slides.append("\n".join(lines))
        return "\n\n".join(slides)

    return raw.decode("utf-8", errors="ignore")


def split_text_chunks(text: str, chunk_size: int = 800, chunk_overlap: int = 120) -> list[str]:
    """Split extracted document text into overlapping chunks respecting paragraph boundaries."""
    cleaned = "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").splitlines()).strip()
    if not cleaned:
        return []

    chunk_size = max(200, chunk_size)
    chunk_overlap = max(0, min(chunk_overlap, chunk_size // 2))

    chunks: list[str] = []
    start = 0
    length = len(cleaned)
    while start < length:
        end = min(start + chunk_size, length)
        if end < length:
            # Prefer breaking at paragraph or sentence boundary
            sep_idx = max(
                cleaned.rfind("\n\n", start + chunk_size // 2, end),
                cleaned.rfind("\n", start + chunk_size // 2, end),
                cleaned.rfind("。", start + chunk_size // 2, end),
                cleaned.rfind(". ", start + chunk_size // 2, end),
            )
            if sep_idx > start:
                end = sep_idx + 1
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        start = max(end - chunk_overlap, start + 1)

    return chunks
