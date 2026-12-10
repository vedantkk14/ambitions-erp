"""The RFQ files: a quote template (.xlsx) and a printable PDF, built with the standard library.

The workbook is deliberately small: one sheet, column A hidden and holding the ids that tie an
uploaded file back to its RFQ, supplier and lines.
"""

import io
import re
import zipfile
from datetime import date, timedelta
from xml.etree import ElementTree
from xml.sax.saxutils import escape

MAX_BYTES = 5 * 1024 * 1024
MAX_UNZIPPED = 20 * 1024 * 1024
_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_EXCEL_EPOCH = date(1899, 12, 30)

COLUMNS = [
    ("id", "ID", 8),
    ("sku", "Item code", 18),
    ("name", "Description", 40),
    ("qty", "Qty", 12),
    ("uom", "Unit", 8),
    ("required_by", "Required by", 14),
    ("can_supply", "Can supply (Y/N)", 16),
    ("unit_price", "Unit price", 14),
    ("quoted_uom", "Quoted unit", 12),
    ("conversion", "Stock units per quoted unit", 26),
    ("lead_time_days", "Lead time (days)", 16),
    ("remarks", "Remarks", 30),
]
HEADER_FIELDS = [
    ("quote_ref", "Quote reference"),
    ("quote_date", "Quote date (yyyy-mm-dd)"),
    ("valid_until", "Valid until (yyyy-mm-dd)"),
    ("currency", "Currency"),
    ("payment_terms", "Payment terms"),
    ("delivery_terms", "Delivery terms"),
]
FIRST_LINE_ROW = 11


def _column(index: int) -> str:
    return chr(ord("A") + index)


def _cell(ref, value, bold=False):
    style = ' s="1"' if bold else ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return f'<c r="{ref}"{style}><v>{value}</v></c>'
    text = escape(str(value))
    return f'<c r="{ref}" t="inlineStr"{style}><is><t xml:space="preserve">{text}</t></is></c>'


def build_template(*, rfq_number, supplier_name, rfq_supplier_id, header, lines) -> bytes:
    """`header` maps HEADER_FIELDS keys to prefills; `lines` map COLUMNS keys to values."""
    rows: dict[int, list[str]] = {
        1: [_cell("A1", f"rfq:{rfq_number}"), _cell("B1", "RFQ", True), _cell("C1", rfq_number)],
        2: [
            _cell("A2", f"supplier:{rfq_supplier_id}"),
            _cell("B2", "Supplier", True),
            _cell("C2", supplier_name),
        ],
    }
    for offset, (key, label) in enumerate(HEADER_FIELDS):
        n = 3 + offset
        rows[n] = [_cell(f"B{n}", label, True), _cell(f"C{n}", header.get(key, ""))]
    rows[FIRST_LINE_ROW - 1] = [
        _cell(f"{_column(i)}{FIRST_LINE_ROW - 1}", label, True)
        for i, (_, label, _w) in enumerate(COLUMNS)
    ]
    for offset, line in enumerate(lines):
        n = FIRST_LINE_ROW + offset
        rows[n] = [
            _cell(f"{_column(i)}{n}", line.get(key, ""))
            for i, (key, _l, _w) in enumerate(COLUMNS)
            if line.get(key, "") != ""
        ]

    cols = "".join(
        f'<col min="{i}" max="{i}" width="{width}" customWidth="1"'
        f"{' hidden=' + chr(34) + '1' + chr(34) if i == 1 else ''}/>"
        for i, (_k, _l, width) in enumerate(COLUMNS, start=1)
    )
    body = "".join(f'<row r="{n}">{"".join(cells)}</row>' for n, cells in sorted(rows.items()))
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    package = "http://schemas.openxmlformats.org/package/2006"
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    parts = {
        "[Content_Types].xml": f'<Types xmlns="{package}/content-types">'
        '<Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{kind}.sheet.main+xml"/>'
        f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{kind}.worksheet+xml"/>'
        f'<Override PartName="/xl/styles.xml" ContentType="{kind}.styles+xml"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="{package}/relationships">'
        f'<Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>",
        "xl/workbook.xml": f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets>'
        '<sheet name="Quote" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{package}/relationships">'
        f'<Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/>'
        f'<Relationship Id="rId2" Type="{rel}/styles" Target="styles.xml"/></Relationships>',
        "xl/styles.xml": f'<styleSheet xmlns="{main}">'
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
        '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        '<fills count="2"><fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill></fills>'
        '<borders count="1"><border/></borders>'
        '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
        '<cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs>'
        "</styleSheet>",
        "xl/worksheets/sheet1.xml": f'<worksheet xmlns="{main}"><cols>{cols}</cols>'
        f"<sheetData>{body}</sheetData></worksheet>",
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, xml in parts.items():
            archive.writestr(name, '<?xml version="1.0" encoding="UTF-8"?>' + xml)
    return buffer.getvalue()


def read_cells(content: bytes) -> dict[str, str]:
    """`{"C4": "text"}` for the first sheet. Raises ValueError for a non-workbook."""
    if len(content) > MAX_BYTES:
        raise ValueError("The file is larger than 5 MB.")
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            if sum(i.file_size for i in archive.infolist()) > MAX_UNZIPPED:
                raise ValueError("The file is too large to read.")

            def parse(name):
                raw = archive.read(name)
                if b"<!DOCTYPE" in raw:
                    raise ValueError("This file cannot be read.")
                return ElementTree.fromstring(raw)

            shared = []
            if "xl/sharedStrings.xml" in archive.namelist():
                shared = [
                    "".join(t.text or "" for t in item.iter(f"{_NS}t"))
                    for item in parse("xl/sharedStrings.xml")
                ]
            sheets = sorted(
                n for n in archive.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)
            )
            root = parse(sheets[0])
            cells = {}
            for cell in root.iter(f"{_NS}c"):
                kind = cell.get("t")
                if kind == "inlineStr":
                    value = "".join(t.text or "" for t in cell.iter(f"{_NS}t"))
                else:
                    value = cell.findtext(f"{_NS}v") or ""
                    if kind == "s" and value:
                        value = shared[int(value)]
                cells[cell.get("r")] = value.strip()
            return cells
    except (zipfile.BadZipFile, KeyError, IndexError, ElementTree.ParseError) as exc:
        raise ValueError("This is not an Excel (.xlsx) file.") from exc


def read_date(value: str) -> date:
    """Accepts yyyy-mm-dd, dd/mm/yyyy or the serial number Excel stores for a date cell."""
    if match := re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", value):
        return date(*map(int, match.groups()))
    if match := re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", value):
        day, month, year = map(int, match.groups())
        return date(year, month, day)
    if re.fullmatch(r"\d{5}(\.0+)?", value):
        return _EXCEL_EPOCH + timedelta(days=int(float(value)))
    raise ValueError("Use a date like 2026-12-31.")


def parse_template(content: bytes) -> dict:
    """`{rfq, rfq_supplier_id, header: {...}, lines: [{row, id, ...}]}` as raw text."""
    cells = read_cells(content)
    rfq = cells.get("A1", "")
    supplier = cells.get("A2", "")
    if not rfq.startswith("rfq:") or not supplier.startswith("supplier:"):
        raise ValueError("Use the quote template downloaded from this RFQ.")
    header = {key: cells.get(f"C{3 + i}", "") for i, (key, _label) in enumerate(HEADER_FIELDS)}
    numbers = sorted({int(m.group(1)) for ref in cells if (m := re.fullmatch(r"[A-Z](\d+)", ref))})
    lines = []
    for n in numbers:
        if n < FIRST_LINE_ROW:
            continue
        row = {key: cells.get(f"{_column(i)}{n}", "") for i, (key, _l, _w) in enumerate(COLUMNS)}
        if any(row.values()):
            lines.append({"row": n, **row})
    return {
        "rfq": rfq[4:],
        "rfq_supplier_id": supplier[len("supplier:") :],
        "header": header,
        "lines": lines,
    }


def build_pdf(title: str, text_lines: list[str]) -> bytes:
    """A plain A4 text document."""

    def safe(text):
        text = text.encode("cp1252", "replace").decode("cp1252")
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    pages = [text_lines[i : i + 48] for i in range(0, len(text_lines), 48)] or [[]]
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""]
    objects.append(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"
    )
    kids = []
    for page in pages:
        stream = f"BT /F1 14 Tf 40 800 Td ({safe(title)}) Tj /F1 9 Tf 0 -26 Td 14 TL "
        stream += " ".join(f"({safe(line[:95])}) '" for line in page) + " ET"
        kids.append(f"{len(objects) + 1} 0 R")
        objects.append(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {len(objects) + 2} 0 R >>"
        )
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode("cp1252")
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return bytes(out)
