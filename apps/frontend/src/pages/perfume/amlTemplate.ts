/**
 * Generates a bilingual EN/ES blank AML declaration template as a printable HTML
 * document and triggers a browser download. The user prints to PDF to get the signed copy.
 */
export function downloadAmlTemplate(partyName = "", partyType: "customer" | "vendor" | "" = "") {
  const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const todayEs = new Date().toLocaleDateString("es-MX", { year: "numeric", month: "long", day: "numeric" });
  const roleEn = partyType === "customer" ? "Customer" : partyType === "vendor" ? "Vendor / Supplier" : "Customer / Vendor";
  const roleEs = partyType === "customer" ? "Cliente" : partyType === "vendor" ? "Proveedor" : "Cliente / Proveedor";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>AML Declaration — ScentsX LLC</title>
<style>
  @page { size: letter portrait; margin: 1in 1in 1in 1in; }
  * { box-sizing: border-box; }
  body { font-family: 'Times New Roman', Times, serif; font-size: 11pt; color: #000; line-height: 1.4; margin: 0; padding: 0; }
  .header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 8pt; margin-bottom: 16pt; }
  .header h1 { font-size: 13pt; font-weight: bold; text-transform: uppercase; letter-spacing: 0.5pt; margin: 0 0 4pt 0; }
  .header .sub { font-size: 10pt; color: #333; margin: 0; }
  .bilingual { display: grid; grid-template-columns: 1fr 1fr; gap: 20pt; margin-bottom: 14pt; }
  .col-en { border-right: 1px solid #ccc; padding-right: 10pt; }
  .col-es { padding-left: 10pt; }
  .lang-label { font-size: 8pt; font-weight: bold; text-transform: uppercase; letter-spacing: 1pt; color: #555; margin-bottom: 4pt; }
  .title { font-size: 12pt; font-weight: bold; text-transform: uppercase; margin-bottom: 8pt; }
  p { margin: 0 0 8pt 0; font-size: 10.5pt; }
  .fields { margin-top: 16pt; border-top: 1px solid #ccc; padding-top: 12pt; }
  .field-row { display: flex; gap: 16pt; margin-bottom: 10pt; }
  .field { flex: 1; }
  .field label { display: block; font-size: 8pt; font-weight: bold; text-transform: uppercase; letter-spacing: 0.4pt; color: #555; margin-bottom: 2pt; }
  .field .line { border-bottom: 1px solid #000; min-height: 18pt; padding-bottom: 2pt; font-size: 11pt; }
  .field .pre { font-size: 11pt; font-weight: normal; color: #000; }
  .signature-block { margin-top: 20pt; display: grid; grid-template-columns: 1fr 1fr; gap: 20pt; }
  .sig-box { border-top: 1px solid #000; padding-top: 4pt; }
  .sig-label { font-size: 8pt; font-weight: bold; text-transform: uppercase; letter-spacing: 0.4pt; color: #555; }
  .notice { margin-top: 14pt; font-size: 8.5pt; color: #444; border-top: 1px solid #ccc; padding-top: 8pt; }
  .footer { margin-top: 20pt; text-align: center; font-size: 7.5pt; color: #666; border-top: 1px solid #ccc; padding-top: 6pt; }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .no-print { display: none; }
  }
  .print-btn { display: block; margin: 12pt auto; padding: 8pt 20pt; font-size: 11pt; cursor: pointer; background: #1B2333; color: #fff; border: none; border-radius: 3px; }
</style>
</head>
<body>
<button class="print-btn no-print" onclick="window.print()">Print / Save as PDF</button>

<div class="header">
  <h1>AML Declaration — Declaración Anti-Lavado de Dinero</h1>
  <p class="sub">ScentsX LLC &nbsp;·&nbsp; No Association with Money Laundering / No Vinculación con Lavado de Dinero</p>
</div>

<div class="bilingual">
  <div class="col-en">
    <div class="lang-label">English</div>
    <div class="title">Declaration of No Association<br>with Money Laundering</div>
    <p>I, the undersigned, acting on behalf of the party identified below (hereinafter "the Declarant"), hereby solemnly declare under penalty of perjury that:</p>
    <p>1. Neither the Declarant nor any of its beneficial owners, officers, directors, or representatives have any direct or indirect association with activities related to money laundering, financing of terrorism, or any other illicit activity prohibited under the Bank Secrecy Act (BSA), the USA PATRIOT Act, FinCEN regulations, or any other applicable federal, state, or local law.</p>
    <p>2. The funds and assets used in transactions with ScentsX LLC originate from legitimate and lawful commercial activities.</p>
    <p>3. The Declarant agrees to promptly notify ScentsX LLC of any change in circumstances that would render this declaration inaccurate.</p>
    <p>4. The Declarant understands that any false statement in this declaration may subject the Declarant to civil or criminal penalties under applicable law.</p>
    <p>This declaration is made in good faith and to the best of the Declarant's knowledge and belief.</p>
  </div>
  <div class="col-es">
    <div class="lang-label">Español</div>
    <div class="title">Declaración de No Vinculación<br>con Lavado de Dinero</div>
    <p>Yo, el suscrito, actuando en representación de la parte identificada a continuación (en adelante "el Declarante"), declaro solemnemente bajo protesta de decir verdad que:</p>
    <p>1. Ni el Declarante ni ninguno de sus propietarios reales, funcionarios, directores o representantes tienen ninguna asociación directa o indirecta con actividades relacionadas con lavado de dinero, financiamiento al terrorismo, o cualquier otra actividad ilícita prohibida por la Ley de Secreto Bancario de los EE.UU. (BSA), la USA PATRIOT Act, regulaciones FinCEN, o cualquier otra ley federal, estatal o local aplicable.</p>
    <p>2. Los fondos y activos utilizados en las transacciones con ScentsX LLC provienen de actividades comerciales legítimas y lícitas.</p>
    <p>3. El Declarante se compromete a notificar de inmediato a ScentsX LLC cualquier cambio de circunstancias que haga inexacta esta declaración.</p>
    <p>4. El Declarante entiende que cualquier declaración falsa en este documento puede sujetarlo a sanciones civiles o penales conforme a la legislación aplicable.</p>
    <p>Esta declaración se realiza de buena fe y conforme al mejor conocimiento y entender del Declarante.</p>
  </div>
</div>

<div class="fields">
  <div class="field-row">
    <div class="field">
      <label>Legal name / Razón social o nombre completo</label>
      <div class="line pre">${partyName || "&nbsp;"}</div>
    </div>
    <div class="field" style="max-width:120pt">
      <label>Relationship / Relación</label>
      <div class="line pre">${roleEn || "&nbsp;"} ${roleEs ? `/ ${roleEs}` : ""}</div>
    </div>
  </div>
  <div class="field-row">
    <div class="field">
      <label>EIN or Tax ID / RFC o ID fiscal</label>
      <div class="line">&nbsp;</div>
    </div>
    <div class="field">
      <label>Business address / Domicilio fiscal</label>
      <div class="line">&nbsp;</div>
    </div>
  </div>
  <div class="field-row">
    <div class="field">
      <label>Date of declaration / Fecha de declaración</label>
      <div class="line pre">${today} / ${todayEs}</div>
    </div>
    <div class="field">
      <label>Valid through / Vigencia</label>
      <div class="line">&nbsp;</div>
    </div>
  </div>
</div>

<div class="signature-block">
  <div class="sig-box">
    <div style="min-height:36pt">&nbsp;</div>
    <div class="sig-label">Signature / Firma del declarante</div>
  </div>
  <div class="sig-box">
    <div style="min-height:36pt">&nbsp;</div>
    <div class="sig-label">Printed name &amp; title / Nombre y cargo</div>
  </div>
  <div class="sig-box" style="margin-top:16pt">
    <div style="min-height:36pt">&nbsp;</div>
    <div class="sig-label">Received by ScentsX / Recibido por ScentsX (name, title, date)</div>
  </div>
  <div class="sig-box" style="margin-top:16pt">
    <div style="min-height:36pt">&nbsp;</div>
    <div class="sig-label">ScentsX representative signature / Firma representante ScentsX</div>
  </div>
</div>

<div class="notice">
  <strong>Notice / Aviso:</strong> This declaration must be completed by an authorized representative of the entity. Full Social Security Numbers, ITINs, or government-issued ID numbers must NOT be written on this form — attach a copy of the ID and record the last 4 digits only. Retain the original signed copy in the compliance file. ScentsX LLC may request re-execution annually or upon material change in business relationship. <em>Esta declaración debe ser completada por un representante autorizado de la entidad. No escriba números completos de Seguridad Social, ITIN o documentos de identidad en este formulario — adjunte copia del documento e indique solo los últimos 4 dígitos. Conserve el original firmado en el expediente de cumplimiento.</em>
</div>

<div class="footer">
  ScentsX LLC &nbsp;·&nbsp; AML Compliance Form v1.0 &nbsp;·&nbsp; Generated ${today} &nbsp;·&nbsp; Internal use only
</div>

<button class="print-btn no-print" onclick="window.print()">Print / Save as PDF</button>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ScentsX-AML-Declaration-Template${partyName ? `-${partyName.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 40)}` : ""}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
