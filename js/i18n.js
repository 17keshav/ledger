"use strict";
/* ---------- Language of the screens (Settings, Company, Appearance) ----------
   The app is written in English. Another language (localStorage "ledger-lang", per browser, like the theme) is applied after
   the page draws: i18nApply() walks the text and the placeholder, title and aria-label attributes under a node and swaps each
   string found in I18N[lang] (exact matches, ignoring the spaces around it and a trailing colon), keeping the English in
   i18nOrig so switching back puts it back. A MutationObserver translates whatever is drawn later (every render, menus,
   dialogs). Elements with data-notr, inputs' values and text areas are left alone; numbers, dates and everything people type
   (names, memos) stay as they are. Strings not in the dictionary show in English. Documents sent out (PDFs, emails, portals)
   stay in English. To add a language, add it to LANGS and give it a dictionary. */
const LANGS = [["en", "English"], ["es", "Español"]];
const langGet = () => { try { const v = localStorage.getItem("ledger-lang"); return LANGS.some(l => l[0] === v) ? v : "en"; } catch(e){ return "en"; } };
const I18N = {es:{
  // Sidebar, menus and page names
  "Home":"Inicio", "Favourites":"Favoritos", "Create":"Crear", "Reports":"Informes", "Settings":"Configuración", "Receivables":"Cuentas por cobrar", "Payables":"Cuentas por pagar",
  "Bank":"Banco", "Fixed assets":"Activos fijos", "Inventory":"Inventario", "Payroll":"Nómina", "Integrations":"Integraciones", "Journal":"Diario", "Month-end close":"Cierre de mes",
  "Invoices & bills":"Facturas y facturas de proveedor", "Quotes & sales orders":"Cotizaciones y pedidos de venta", "Recurring":"Recurrentes", "Saved reports":"Informes guardados", "Cash flow forecast":"Previsión de flujo de caja",
  "Inventory ledger":"Libro de inventario", "Lot tracking":"Seguimiento de lotes", "Approvals":"Aprobaciones", "Expense reports":"Informes de gastos", "Amortization & deferrals":"Amortizaciones y diferidos",
  "Allocations":"Asignaciones", "Accounting books":"Libros contables", "Currencies":"Monedas", "Consolidated statements":"Estados consolidados", "Demand planning":"Planificación de la demanda",
  "Customer portal":"Portal de clientes", "Report schedules":"Informes programados", "Sales pipeline":"Embudo de ventas", "Subscriptions":"Suscripciones", "Online stores":"Tiendas en línea", "Ramp":"Ramp",
  "Batch entry":"Entrada por lotes", "Royalties":"Regalías", "Royalty report":"Informe de regalías", "Budget vs actual":"Presupuesto frente a real", "Receiving":"Recepción", "To receive":"Por recibir", "Received, not billed":"Recibido, no facturado", "In transit":"En tránsito", "Receive":"Recibir", "Date received":"Fecha de recepción", "Ordered":"Pedido", "Receiving now":"Recibiendo ahora", "Licensors":"Licenciantes", "License terms":"Condiciones de licencia", "Bill date":"Fecha de la factura", "Inventory valuation":"Valoración del inventario", "Sales and margins":"Ventas y márgenes", "Profit & loss":"Pérdidas y ganancias",
  "Balance sheet":"Balance general", "Cash flow":"Flujo de caja", "Trial balance":"Balance de comprobación", "General ledger":"Libro mayor", "Books health check":"Revisión de los libros",
  "Accounts":"Cuentas", "Budgets":"Presupuestos", "Sales tax":"Impuesto sobre las ventas", "Locations":"Ubicaciones", "Departments":"Departamentos", "Calendar":"Calendario", "Company":"Empresa", "Company details":"Datos de la empresa",
  "Audit log":"Registro de auditoría", "Financial ratios":"Ratios financieros", "Earlier versions":"Versiones anteriores", "Time & mileage":"Tiempo y kilometraje", "Reclassify transactions":"Reclasificar transacciones",
  "Merge duplicates":"Combinar duplicados", "Custom report":"Informe personalizado", "Projects":"Proyectos", "Receipts":"Recibos", "Users and roles":"Usuarios y roles", "Bins":"Estantes",
  "Budget scenarios":"Escenarios de presupuesto", "Cost method":"Método de costo", "Cost methods":"Métodos de costo", "Time off, benefits and tax forms":"Ausencias, beneficios y formularios fiscales", "Price levels and promotions":"Niveles de precio y promociones",
  "Purchase requisitions":"Solicitudes de compra", "Revenue contracts":"Contratos de ingresos", "Serial numbers":"Números de serie", "Sales tax by ZIP code":"Impuesto sobre las ventas por código postal", "Vendor portal":"Portal de proveedores",
  "Accounting entries":"Asientos contables", "Accounts & structure":"Cuentas y estructura", "Analysis":"Análisis", "Buying & selling":"Compra y venta", "Clean-up & checks":"Limpieza y revisiones",
  "Customers & invoices":"Clientes y facturas", "Financial statements":"Estados financieros", "Getting paid":"Cobros", "Items":"Artículos", "Pay":"Pagar", "Paying":"Pagos", "Payments":"Pagos", "People":"Personas",
  "Projects & time":"Proyectos y tiempo", "Purchases":"Compras", "Sales & inventory":"Ventas e inventario", "Sales":"Ventas", "Spend management":"Gestión de gastos", "Stock":"Existencias", "Vendors & bills":"Proveedores y facturas",
  "Your reports":"Tus informes", "Invoices":"Facturas", "Sales receipts":"Recibos de venta", "Credit notes":"Notas de crédito", "Quotes":"Cotizaciones", "Sales orders":"Pedidos de venta", "Bills":"Facturas de proveedor",
  "Vendor credits":"Créditos de proveedor", "Purchase orders":"Órdenes de compra", "Aging and invoices":"Antigüedad y facturas", "Customers":"Clientes", "AR subledger":"Auxiliar de cuentas por cobrar",
  "Customer statements":"Estados de cuenta de clientes", "Receive payments":"Recibir pagos", "Customer deposits":"Depósitos de clientes", "Collections":"Cobranza", "Payment reminders":"Recordatorios de pago",
  "Aging and bills":"Antigüedad y facturas de proveedor", "Vendors":"Proveedores", "AP subledger":"Auxiliar de cuentas por pagar", "Pay bills":"Pagar facturas", "Pay several bills":"Pagar varias facturas",
  "Vendor prepayments":"Anticipos a proveedores", "Bill approvals":"Aprobación de facturas", "Import a statement":"Importar un extracto", "Reconcile":"Conciliar", "Bank deposits":"Depósitos bancarios",
  "Asset register":"Registro de activos", "Asset categories":"Categorías de activos", "Fixed asset report":"Informe de activos fijos", "Assemblies":"Ensamblajes", "Stock on hand":"Existencias disponibles",
  "Opening stock":"Existencias iniciales", "Stock count":"Recuento de existencias", "Transfer":"Traspaso", "Reorder":"Reabastecer", "Sales by item":"Ventas por artículo", "Run payroll":"Procesar nómina",
  "Pay runs":"Nóminas procesadas", "Year-end":"Cierre de año", "Employees":"Empleados", "Org chart":"Organigrama",
  // Home
  "Cash":"Efectivo", "Net income":"Resultado neto", "Needs attention":"Requiere atención", "Quick actions":"Acciones rápidas", "Recent entries":"Asientos recientes", "Hide amounts":"Ocultar importes",
  "Show amounts":"Mostrar importes", "Income and expenses":"Ingresos y gastos", "Expense breakdown":"Desglose de gastos", "Journal entry":"Asiento de diario", "New invoice":"Nueva factura", "New bill":"Nueva factura de proveedor",
  "New customer":"Nuevo cliente", "New vendor":"Nuevo proveedor", "New item":"Nuevo artículo", "My dashboard":"Mi panel", "Nothing needs attention.":"Nada requiere atención.",
  // Buttons
  "Save":"Guardar", "Cancel":"Cancelar", "Done":"Listo", "Edit":"Editar", "Copy":"Copiar", "Delete":"Eliminar", "Close":"Cerrar", "Back":"Volver", "New":"Nuevo", "Add":"Añadir", "Remove":"Quitar", "Print":"Imprimir",
  "Download":"Descargar", "Download PDF":"Descargar PDF", "Download CSV":"Descargar CSV", "Email":"Correo electrónico", "Search":"Buscar", "Filter":"Filtrar", "Clear":"Borrar", "Apply":"Aplicar", "Post":"Contabilizar",
  "Import":"Importar", "Export":"Exportar", "Undo":"Deshacer", "Rename":"Cambiar nombre", "Update":"Actualizar", "View":"Ver", "Show":"Mostrar", "Hide":"Ocultar", "Next":"Siguiente", "Previous":"Anterior",
  "Yes":"Sí", "No":"No", "Today":"Hoy", "Change":"Cambiar", "Move":"Mover", "Count":"Contar", "Approve":"Aprobar", "Reject":"Rechazar", "Discard":"Descartar", "Submit":"Enviar", "Actions":"Acciones", "More":"Más",
  "Add item line":"Añadir línea de artículo", "Add line":"Añadir línea", "Add a line":"Añadir una línea", "Save as custom report":"Guardar como informe personalizado", "Leave without saving":"Salir sin guardar",
  "Stay on this page":"Quedarse en esta página", "Make inactive":"Desactivar", "Make active":"Activar", "Receive payment":"Recibir pago", "Pay bill":"Pagar factura", "Reverse":"Revertir", "Repeat":"Repetir",
  "Write off":"Cancelar como incobrable", "Post the count":"Contabilizar el recuento", "New bin":"Nuevo estante", "Count this bin":"Contar este estante", "No bin":"Sin estante", "Collapse":"Contraer", "Show inactive":"Mostrar inactivos", "Fill them in":"Completarlos",
  // Fields and columns
  "Date":"Fecha", "No.":"N.º", "Number":"Número", "Memo":"Nota", "Account":"Cuenta", "Debit":"Débito", "Credit":"Crédito", "Amount":"Importe", "Total":"Total", "Totals":"Totales", "Subtotal":"Subtotal",
  "Balance":"Saldo", "Opening balance":"Saldo inicial", "Closing balance":"Saldo final", "Customer":"Cliente", "Vendor":"Proveedor", "Customer or vendor":"Cliente o proveedor", "Description":"Descripción",
  "Quantity":"Cantidad", "Unit price":"Precio unitario", "Unit cost":"Costo unitario", "Price":"Precio", "Cost":"Costo", "Location":"Ubicación", "Department":"Departamento", "Status":"Estado", "Due date":"Fecha de vencimiento",
  "Due":"Vence", "Invoice":"Factura", "Bill":"Factura de proveedor", "Paid":"Pagado", "Unpaid":"Sin pagar", "Overdue":"Vencido", "Open":"Abierto", "Closed":"Cerrado", "Draft":"Borrador", "Name":"Nombre", "Code":"Código",
  "Type":"Tipo", "Category":"Categoría", "Item":"Artículo", "SKU":"SKU", "Terms":"Condiciones", "Phone":"Teléfono", "Address":"Dirección", "Notes":"Notas", "Note":"Nota", "From":"Desde", "To":"Hasta", "As of":"Al",
  "Period":"Período", "This period":"Este período", "Last period":"Período anterior", "Year to date":"Año hasta la fecha", "This year":"Este año", "Last year":"Año anterior", "Revenue":"Ingresos", "Income":"Ingresos",
  "Expenses":"Gastos", "Expense":"Gasto", "Cost of sales":"Costo de ventas", "Gross profit":"Utilidad bruta", "Gross margin":"Margen bruto", "Net margin":"Margen neto", "Assets":"Activos", "Liabilities":"Pasivos",
  "Equity":"Patrimonio", "Total assets":"Total de activos", "Total liabilities":"Total de pasivos", "Total equity":"Total de patrimonio", "Method":"Método", "On hand":"Disponible", "Value":"Valor",
  "Serial number":"Número de serie", "Bin":"Estante", "Lot":"Lote", "Find an item":"Buscar un artículo", "All items":"Todos los artículos", "All locations":"Todas las ubicaciones",
  "All departments":"Todos los departamentos", "Any status":"Cualquier estado", "Detail":"Detalle", "Summary":"Resumen", "Non-zero lines only":"Solo líneas distintas de cero", "Basis":"Base", "Accrual":"Devengo", "Compare with":"Comparar con", "None":"Ninguno",
  "Document":"Documento", "Documents":"Documentos", "Payment":"Pago", "Deposit":"Depósito", "Memo or description":"Nota o descripción", "Reference":"Referencia", "Currency":"Moneda", "Theme":"Tema", "Language":"Idioma",
  "Appearance":"Apariencia", "Match this device":"Igual que este dispositivo", "Light":"Claro", "Dark":"Oscuro", "Your data":"Tus datos", "Units held":"Unidades", "Last counted":"Último recuento", "Never":"Nunca",
  "Expected":"Esperado", "Counted":"Contado", "Difference":"Diferencia", "Default bin":"Estante predeterminado", "Default bins":"Estantes predeterminados", "Stock by bin":"Existencias por estante",
  "Move stock":"Mover existencias", "Cycle count":"Recuento cíclico", "First received":"Primera recepción", "Last movement":"Último movimiento", "What happened":"Qué pasó", "Received":"Recibido", "Price adjustment":"Ajuste de precio", "Price differences on received goods":"Diferencias de precio en mercancía recibida", "Tolerance amount":"Importe de tolerancia", "Tolerance, % of the received value":"Tolerancia, % del valor recibido", "Sold":"Vendido",
  "Out":"Salida", "In":"Entrada", "Method today":"Método actual", "Changes":"Cambios", "Average cost":"Costo promedio", "Standard cost":"Costo estándar", "FIFO":"FIFO", "Quantity on hand":"Cantidad disponible", "Wholesale price":"Precio mayorista",
  "MSRP":"Precio de venta sugerido", "Track lots":"Seguimiento de lotes", "Track serial numbers":"Seguimiento de números de serie", "Taxable":"Sujeto a impuestos", "Unit":"Unidad", "Barcode":"Código de barras",
  "Collection":"Colección", "Licensor":"Licenciante", "Reorder at":"Reabastecer en", "Reorder quantity":"Cantidad a reabastecer", "Lead time (days)":"Plazo de entrega (días)", "Employee":"Empleado",
  "Hours":"Horas", "Rate":"Tarifa", "Gross pay":"Salario bruto", "Net pay":"Salario neto", "Taxes":"Impuestos", "Deductions":"Deducciones", "Project":"Proyecto",
}};
const i18nOrig = new WeakMap(), i18nAttrs = ["placeholder", "title", "aria-label"];
let i18nObs = null;
function i18nWord(s){
  const D = I18N[langGet()]; if (!D || !s) return null;
  const t = s.trim(); if (!t) return null;
  if (D[t]) return s.replace(t, D[t]);
  const m = t.match(/^(.*?)(:|…)$/); if (m && D[m[1]]) return s.replace(t, D[m[1]] + m[2]);
  const b = t.match(/^‹ (.+)$/); if (b && D[b[1]]) return s.replace(t, "‹ " + D[b[1]]);
  return null;
}
const i18nSkip = el => !el || el.closest("script,style,textarea,[data-notr]");
function i18nApply(root){
  if (langGet() === "en" || !root) return;
  if (root.nodeType === 3){ if (!i18nSkip(root.parentElement)){ const v = i18nWord(root.nodeValue); if (v != null && v !== root.nodeValue){ if (!i18nOrig.has(root)) i18nOrig.set(root, root.nodeValue); root.nodeValue = v; } } return; }
  if (root.nodeType !== 1 || i18nSkip(root)) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())){ if (i18nSkip(n.parentElement)) continue; const v = i18nWord(n.nodeValue); if (v != null && v !== n.nodeValue){ if (!i18nOrig.has(n)) i18nOrig.set(n, n.nodeValue); n.nodeValue = v; } }
  for (const el of [root, ...root.querySelectorAll("[placeholder],[title],[aria-label]")]) for (const a of i18nAttrs){
    if (!el.hasAttribute || !el.hasAttribute(a) || i18nSkip(el)) continue;
    const v = i18nWord(el.getAttribute(a)); if (v != null){ const o = i18nOrig.get(el) || {}; if (!(a in o)) o[a] = el.getAttribute(a); i18nOrig.set(el, o); el.setAttribute(a, v); }
  }
}
// Puts the English back on what's on screen now.
function i18nRestore(){
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) if (i18nOrig.has(n)) n.nodeValue = i18nOrig.get(n);
  for (const el of document.body.querySelectorAll("*")){ const o = i18nOrig.get(el); if (o && typeof o === "object") for (const a in o) el.setAttribute(a, o[a]); }
}
function i18nStart(){
  document.documentElement.lang = langGet();
  if (i18nObs){ i18nObs.disconnect(); i18nObs = null; }
  if (langGet() === "en") return;
  i18nApply(document.body);
  i18nObs = new MutationObserver(recs => { for (const r of recs) for (const n of r.addedNodes) i18nApply(n); });
  i18nObs.observe(document.body, {childList:true, subtree:true});
}
function langSet(v){
  try { if (v === "en") localStorage.removeItem("ledger-lang"); else localStorage.setItem("ledger-lang", v); } catch(e){}
  if (langGet() === "en"){ if (i18nObs){ i18nObs.disconnect(); i18nObs = null; } i18nRestore(); document.documentElement.lang = "en"; render(); }
  else { render(); i18nStart(); }
}
const langPanel = () => `<label style="max-width:320px">Language<select data-lang data-notr>${LANGS.map(([k, n]) => `<option value="${k}" ${k === langGet() ? "selected" : ""}>${n}</option>`).join("")}</select></label>
  <p class="hint" style="margin:0">The language of the screens in this browser. Names, memos and amounts stay as typed, and invoices, statements and emails stay in English.</p>`;
X.change.push(t => { if (!t.hasAttribute("data-lang")) return false; langSet(t.value); return true; });
if (document.body) i18nStart(); else document.addEventListener("DOMContentLoaded", i18nStart);
