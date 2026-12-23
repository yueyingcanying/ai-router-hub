"""Recreate acceptance inputs with fresh markers (requires Pillow, python-docx,
openpyxl, python-pptx and reportlab). No account or model required."""
import json
from pathlib import Path
import secrets
import sys

base = Path(__file__).resolve().parents[1] / "audit"
sys.path.insert(0, str(base / "fixturelib"))
from docx import Document
from openpyxl import Workbook
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from reportlab.pdfgen.canvas import Canvas

out = base / "fixtures"
out.mkdir(parents=True, exist_ok=True)
manifest = {}


def marker(ext):
    value = "HUB-" + secrets.token_hex(6).upper()
    manifest[f"sample.{ext}"] = value
    return value


(out / "sample.txt").write_bytes(("中文简体测试 " + marker("txt")).encode("gb18030"))
pdf = Canvas(str(out / "sample.pdf"))
pdf.drawString(72, 700, "Page one")
pdf.showPage()
pdf.drawString(72, 650, marker("pdf"))
pdf.save()

doc = Document()
doc.add_paragraph("验收表格")
doc.add_table(1, 2).cell(0, 1).text = marker("docx")
doc.save(out / "sample.docx")

book = Workbook()
book.active["B5"] = marker("xlsx")
book.create_sheet("第二页")["A1"] = "=3+5"
book.save(out / "sample.xlsx")

deck = Presentation()
slide = deck.slides.add_slide(deck.slide_layouts[0])
slide.shapes.title.text = "测试标题"
slide.placeholders[1].text = marker("pptx")
deck.save(out / "sample.pptx")

img = Image.new("RGB", (800, 240), "#FFFFFF")
draw = ImageDraw.Draw(img)
draw.rectangle((0, 0, 799, 70), fill="#187D8A")
draw.text((400, 150), marker("png"), anchor="mm", font=ImageFont.load_default(60), fill="black")
img.save(out / "sample.png")
(out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
