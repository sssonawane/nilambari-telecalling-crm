import PDFDocument from 'pdfkit';

const NAVY = '#0b2545';
const GOLD = '#b8912a';
const GREEN = '#1f9d55';

function renderPdf(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'NILAMBARI TEAM', Author: 'NILAMBARI TEAM' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      build(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function header(doc: PDFKit.PDFDocument, title: string, sub?: string) {
  doc.rect(0, 0, doc.page.width, 96).fill(NAVY);
  doc.fillColor(GOLD).fontSize(22).font('Helvetica-Bold').text('NILAMBARI TEAM', 48, 26);
  doc.fillColor('#ffffff').fontSize(11).font('Helvetica').text('Religare DigiPay · Maharashtra', 48, 54);
  doc.fillColor('#ffffff').fontSize(9).text('NILAMBARI TELECALLING CRM', 48, 70);
  doc.fillColor(NAVY).fontSize(16).font('Helvetica-Bold').text(title, 48, 122);
  if (sub) doc.fillColor('#555555').fontSize(10).font('Helvetica').text(sub, 48, 146);
  doc.moveTo(48, sub ? 166 : 150).lineTo(doc.page.width - 48, sub ? 166 : 150).strokeColor(GOLD).lineWidth(1.5).stroke();
  return sub ? 184 : 168;
}

function kv(doc: PDFKit.PDFDocument, y: number, label: string, value: string, highlight = false): number {
  doc.font('Helvetica').fontSize(10).fillColor('#555555').text(label, 48, y, { width: 200 });
  doc
    .font(highlight ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(highlight ? 12 : 10)
    .fillColor(highlight ? GREEN : NAVY)
    .text(value, 250, y, { width: doc.page.width - 298, align: 'right' });
  doc.moveTo(48, y + 18).lineTo(doc.page.width - 48, y + 18).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
  return y + 26;
}

function formatDate(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d) : d;
  if (Number.isNaN(date.getTime())) return String(d);
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${date.getUTCFullYear()}`;
}

export type ReceiptData = {
  receiptNo: string;
  paymentDate: string;
  callerName: string;
  callerLoginId: string;
  totalEarned: number;
  previouslyPaid: number;
  currentPayment: number;
  remainingBalance: number;
  method: string;
  utr: string;
  remarks: string;
  status: string;
};

export function generateReceiptPdf(r: ReceiptData): Promise<Buffer> {
  return renderPdf((doc) => {
    let y = header(doc, 'COMMISSION PAYMENT RECEIPT', `Receipt No: ${r.receiptNo}`);
    y = kv(doc, y, 'Receipt Number', r.receiptNo);
    y = kv(doc, y, 'Payment Date', formatDate(r.paymentDate));
    y = kv(doc, y, 'Caller Name', r.callerName);
    y = kv(doc, y, 'Caller ID', r.callerLoginId);
    y += 8;
    y = kv(doc, y, 'Total Earned Commission', `Rs ${r.totalEarned.toFixed(2)}`);
    y = kv(doc, y, 'Previously Paid', `Rs ${r.previouslyPaid.toFixed(2)}`);
    y = kv(doc, y, 'Current Payment', `Rs ${r.currentPayment.toFixed(2)}`, true);
    y = kv(doc, y, 'Remaining Balance', `Rs ${r.remainingBalance.toFixed(2)}`);
    y = kv(doc, y, 'Payment Method', r.method === 'UPI' ? 'UPI / Google Pay / PhonePe' : 'Bank Transfer');
    y = kv(doc, y, 'UTR / Transaction ID', r.utr || '-');
    y = kv(doc, y, 'Payment Status', r.status);
    if (r.remarks) y = kv(doc, y, 'Remarks', r.remarks);

    doc
      .fontSize(9)
      .fillColor('#666666')
      .font('Helvetica')
      .text(
        'This receipt is generated only for a payment recorded by an authorised NILAMBARI TEAM admin. ' +
          'Commission allocation per verified ID: Caller Rs 500, Admin Rs 400, NILAMBARI TEAM Rs 1200.',
        48,
        y + 18,
        { width: doc.page.width - 96 },
      );
    doc
      .fillColor(NAVY)
      .fontSize(9)
      .text(`Generated on ${formatDate(new Date())} · NILAMBARI TELECALLING CRM · Religare DigiPay`, 48, doc.page.height - 60, {
        width: doc.page.width - 96,
        align: 'center',
      });
  });
}

export type ReportTable = {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  summary?: [string, string][];
};

export function generateReportPdf(t: ReportTable): Promise<Buffer> {
  return renderPdf((doc) => {
    let y = header(doc, t.title, t.subtitle);
    const pageWidth = doc.page.width - 96;
    const colWidth = pageWidth / t.headers.length;
    const drawHead = () => {
      doc.rect(48, y, pageWidth, 22).fill(NAVY);
      t.headers.forEach((h, i) => {
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text(String(h), 52 + i * colWidth, y + 6, {
          width: colWidth - 6,
          align: i === 0 ? 'left' : 'right',
        });
      });
      y += 28;
    };
    drawHead();
    for (const row of t.rows) {
      if (y > doc.page.height - 110) {
        doc.addPage();
        y = 48;
        drawHead();
      }
      row.forEach((cell, i) => {
        doc.fillColor(NAVY).font('Helvetica').fontSize(9).text(String(cell ?? ''), 52 + i * colWidth, y, {
          width: colWidth - 6,
          align: i === 0 ? 'left' : 'right',
        });
      });
      y += 18;
    }
    if (t.summary && t.summary.length) {
      y += 12;
      doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text('Summary', 48, y);
      y += 20;
      for (const [k, v] of t.summary) {
        if (y > doc.page.height - 80) {
          doc.addPage();
          y = 48;
        }
        doc.font('Helvetica').fontSize(10).fillColor('#555555').text(k, 48, y, { width: 300 });
        doc.font('Helvetica-Bold').fillColor(GREEN).text(v, 348, y, { width: pageWidth - 300, align: 'right' });
        y += 20;
      }
    }
    doc
      .fillColor('#666666')
      .fontSize(8)
      .font('Helvetica')
      .text(`Generated on ${formatDate(new Date())} · NILAMBARI TELECALLING CRM`, 48, doc.page.height - 50, {
        width: pageWidth,
        align: 'center',
      });
  });
}

export { formatDate };
