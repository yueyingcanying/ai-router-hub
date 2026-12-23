"""Additional negative inputs. Run after extract-fixtures.py."""
from pathlib import Path
import sys
base = Path(__file__).resolve().parents[1] / "audit"
sys.path.insert(0, str(base / "fixturelib"))
from reportlab.pdfgen.canvas import Canvas

out = base / "negative"
out.mkdir(parents=True, exist_ok=True)
doc = Canvas(str(out / "scan.pdf"))
doc.drawImage(str(base / "fixtures" / "sample.png"), 50, 400, width=400, height=120)
doc.save()

doc = Canvas(str(out / "locked.pdf"), encrypt="fixture-password")
doc.drawString(72, 650, "test")
doc.save()
