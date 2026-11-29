import * as XLSX from "xlsx-js-style";

/**
 * Advanced Export using xlsx-js-style to create a professional Arabic RTL shipping manifest.
 * All monetary values are exported as clean numbers without embedded currency text for Excel calculations.
 */
export function exportOrdersToExcel(orders, profiles, allOrderItems, batches) {
  if (!orders || orders.length === 0) return false;

  const getProfileName = (id) => profiles?.find((p) => p.id === id)?.full_name || "—";
  const getBatchName = (id) => batches?.find((b) => b.id === id)?.shipping_company || "—";

  const extractGovernorate = (addr) => {
    if (!addr) return "—";
    const commonGovs = [
      "القاهرة", "الجيزة", "القليوبية",
      "الإسكندرية", "الاسكندرية", "الدقهلية", "الشرقية", "الغربية",
      "المنوفية", "البحيرة", "كفر الشيخ", "دمياط",
      "الإسماعيلية", "السويس", "بورسعيد",
      "بني سويف", "الفيوم", "المنيا", "أسيوط", "سوهاج", "قنا",
      "الأقصر", "أسوان", "البحر الأحمر", "الوادي الجديد", "مطروح",
      "شمال سيناء", "جنوب سيناء"
    ];
    for (let g of commonGovs) {
      if (addr.includes(g)) return g;
    }
    return "—";
  };

  const statusMap = {
    pending: "قيد الانتظار",
    confirmed: "تم التأكيد",
    preparing: "جاري التجهيز",
    shipped: "تم الشحن",
    in_delivery: "جاري التوصيل",
    delivered: "تم التوصيل",
    returned: "مرتجع",
    cancelled: "ملغي",
    refused: "رفض",
    refused_and_paid: "رفض ودفع شحن",
    recycled: "تدوير",
  };

  const rawHeaders = [
    "رقم", "اسم العميل", "رقم الهاتف", "المحافظة", "العنوان", 
    "المنتج", "العدد", "الكمية المطلوبة / المسلمة", "السعر", 
    "شركة الشحن", "حالة التسليم", "ملاحظات"
  ];
  
  const headers = rawHeaders.reverse();

  let excelRows = [];
  excelRows.push(["Friends Wear", "", "", "", "", "", "", "", "", "", "", ""]);
  const dateStr = new Intl.DateTimeFormat("ar-EG", { dateStyle: "long" }).format(new Date());
  excelRows.push([`تاريخ اليوم: ${dateStr}`, "", "", "", "", "", "", "", "", "", "", ""]);
  excelRows.push(["", "", "", "", "", "", "", "", "", "", "", ""]);
  excelRows.push(headers);

  let rowIndex = 1;
  let totalOrderCount = 0;
  let totalAmount = 0;

  orders.forEach((order) => {
    totalOrderCount++;
    const orderPriceNum = order.total_price ? parseFloat(order.total_price) : 0;
    totalAmount += orderPriceNum;
    const items = allOrderItems?.filter((i) => i.order_id === order.id) || [];
    
    if (items.length === 0) {
       const rowData = [
         rowIndex++,
         order.customer_name || "—",
         order.customer_phone || "—",
         extractGovernorate(order.customer_address),
         order.customer_address || "—",
         "—",
         "—",
         "—",
         orderPriceNum, // Numeric value
         order.batch_id ? getBatchName(order.batch_id) : "—",
         statusMap[order.delivery_status || order.status] || order.status || "—",
         order.courier_note
           ? `${order.courier_note} (${order.invoice ? `#${order.invoice}` : ""})`
           : order.invoice
           ? `Invoice: ${order.invoice}`
           : "—"
       ].reverse();
       excelRows.push(rowData);
    } else {
       const groupedItems = items.reduce((acc, item) => {
         const existing = acc.find(i => i.name === item.name);
         if (existing) {
            existing.quantity = (parseInt(existing.quantity) || 0) + (parseInt(item.quantity) || 1);
            existing.delivered_quantity = (parseInt(existing.delivered_quantity) || 0) + (parseInt(item.delivered_quantity) || existing.quantity);
         } else {
            acc.push({ ...item });
         }
         return acc;
       }, []);
       
       groupedItems.forEach((item, idx) => {
         const qtyStr = item.delivered_quantity !== undefined ? `${item.quantity} / ${item.delivered_quantity}` : `${item.quantity} / ${item.quantity}`;
         const rowData = [
           idx === 0 ? rowIndex++ : "",
           order.customer_name || "—",
           order.customer_phone || "—",
           extractGovernorate(order.customer_address),
           order.customer_address || "—",
           item.name || "—",
           item.quantity || 1,
           qtyStr,
           idx === 0 ? orderPriceNum : "", // Numeric value on first row
           order.batch_id ? getBatchName(order.batch_id) : "—",
           statusMap[order.delivery_status || order.status] || order.status || "—",
           order.courier_note
             ? `${order.courier_note} (${order.invoice ? `#${order.invoice}` : ""})`
             : order.invoice
             ? `Invoice: ${order.invoice}`
             : "—"
         ].reverse();
         excelRows.push(rowData);
       });
    }
  });

  // Footer Row
  excelRows.push(["", "", "", "", "", "", "", "", totalAmount, "", "إجمالي الطلبات:", totalOrderCount].reverse());

  const ws = XLSX.utils.aoa_to_sheet(excelRows);
  ws['!dir'] = 'rtl';
  ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0 };
  ws['!margins'] = { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };

  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } }
  ];

  ws['!cols'] = [
    { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 12 }, { wch: 8 }, { wch: 8 },
    { wch: 25 }, { wch: 35 }, { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 5 },
  ];

  const borderEdges = { style: "thin", color: { rgb: "000000" } };
  const fullBorder = { top: borderEdges, bottom: borderEdges, left: borderEdges, right: borderEdges };
  
  for (let r = 0; r < excelRows.length; r++) {
    for (let c = 0; c < 12; c++) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      if (!ws[cellRef]) ws[cellRef] = { t: 's', v: '' };

      ws[cellRef].s = {
        font: { name: "Arial", sz: 12 },
        alignment: { horizontal: "center", vertical: "center", wrapText: true },
        border: fullBorder
      };

      if (r === 0) {
        ws[cellRef].s.font = { name: "Arial", sz: 18, bold: true };
        ws[cellRef].s.border = {};
      }
      
      if (r === 1) {
        ws[cellRef].s.font = { name: "Arial", sz: 14, italic: true };
        ws[cellRef].s.border = {};
      }

      if (r === 3) {
        ws[cellRef].s.font = { name: "Arial", sz: 12, bold: true, color: { rgb: "FFFFFF" } };
        ws[cellRef].s.fill = { fgColor: { rgb: "333333" } };
      }
      
      if (r === excelRows.length - 1) {
         ws[cellRef].s.font = { name: "Arial", sz: 12, bold: true };
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "كشف الشحنات");

  const todayStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `FriendsWear_Shipping_${todayStr}.xlsx`);
  
  return true;
}

export function exportBatchToExcel(batch, orders, allOrderItems) {
  if (!orders || orders.length === 0) return false;

  const getBatchName = () => batch?.shipping_company || "—";
  
  const extractGovernorate = (addr) => {
    if (!addr) return "—";
    const commonGovs = [
      "القاهرة", "الجيزة", "القليوبية",
      "الإسكندرية", "الاسكندرية", "الدقهلية", "الشرقية", "الغربية",
      "المنوفية", "البحيرة", "كفر الشيخ", "دمياط",
      "الإسماعيلية", "السويس", "بورسعيد",
      "بني سويف", "الفيوم", "المنيا", "أسيوط", "سوهاج", "قنا",
      "الأقصر", "أسوان", "البحر الأحمر", "الوادي الجديد", "مطروح",
      "شمال سيناء", "جنوب سيناء"
    ];
    for (let g of commonGovs) {
      if (addr.includes(g)) return g;
    }
    return "—";
  };

  const deliveryStatusTranslate = {
    pending: "قيد التوصيل",
    delivered: "تم التسليم",
    partially_delivered: "تسليم جزئي",
    not_delivered: "لم يتم التسليم",
    returned: "مرتجع",
    refused: "رفض",
    refused_and_paid: "رفض ودفع شحن",
    recycled: "تدوير",
  };

  const rawHeaders = [
    "رقم", "اسم العميل", "رقم الهاتف", "المحافظة", "العنوان", 
    "المنتج", "العدد", "الكمية المطلوبة / المسلمة", "السعر", 
    "شركة الشحن", "حالة التسليم", "ملاحظات"
  ];
  
  const headers = rawHeaders.reverse();

  let excelRows = [];
  excelRows.push(["Friends Wear", "", "", "", "", "", "", "", "", "", "", ""]);
  const dateStr = new Intl.DateTimeFormat("ar-EG", { dateStyle: "long" }).format(new Date());
  excelRows.push([`تاريخ اليوم: ${dateStr}`, "", "", "", "", "", "", "", "", `كشف شحن شركة: ${getBatchName()}`, "", ""]);
  excelRows.push(["", "", "", "", "", "", "", "", "", "", "", ""]);
  excelRows.push(headers);

  let rowIndex = 1;
  let totalOrderCount = 0;
  let totalAmount = 0;

  orders.forEach((order) => {
    totalOrderCount++;
    const orderPriceNum = order.total_price ? parseFloat(order.total_price) : 0;
    totalAmount += orderPriceNum;
    const items = allOrderItems?.filter((i) => i.order_id === order.id) || [];
    
    if (items.length === 0) {
       const rowData = [
         rowIndex++,
         order.customer_name || "—",
         order.customer_phone || "—",
         extractGovernorate(order.customer_address),
         order.customer_address || "—",
         "—",
         "—",
         "—",
         orderPriceNum, // Numeric cell
         getBatchName(),
         deliveryStatusTranslate[order.delivery_status || 'pending'] || "—",
         order.courier_note
           ? `${order.courier_note} (${order.invoice ? `#${order.invoice}` : ""})`
           : order.invoice
           ? `Invoice: ${order.invoice}`
           : "—"
       ].reverse();
       excelRows.push(rowData);
    } else {
       const groupedItems = items.reduce((acc, item) => {
         const existing = acc.find(i => i.name === item.name);
         if (existing) {
            existing.quantity = (parseInt(existing.quantity) || 0) + (parseInt(item.quantity) || 1);
            existing.delivered_quantity = (parseInt(existing.delivered_quantity) || 0) + (parseInt(item.delivered_quantity) || existing.quantity);
         } else {
            acc.push({ ...item });
         }
         return acc;
       }, []);
       
       groupedItems.forEach((item, idx) => {
         const qtyStr = `${item.quantity} / ${item.delivered_quantity ?? item.quantity}`;
         const rowData = [
           idx === 0 ? rowIndex++ : "",
           order.customer_name || "—",
           order.customer_phone || "—",
           extractGovernorate(order.customer_address),
           order.customer_address || "—",
           item.name || "—",
           item.quantity || 1,
           qtyStr,
           idx === 0 ? orderPriceNum : "", // Numeric cell
           getBatchName(),
           deliveryStatusTranslate[order.delivery_status || 'pending'] || "—",
           order.courier_note
             ? `${order.courier_note} (${order.invoice ? `#${order.invoice}` : ""})`
             : order.invoice
             ? `Invoice: ${order.invoice}`
             : "—"
         ].reverse();
         excelRows.push(rowData);
       });
    }
  });

  excelRows.push(["", "", "", "", "", "", "", "", totalAmount, "", "إجمالي الطلبات:", totalOrderCount].reverse());

  const ws = XLSX.utils.aoa_to_sheet(excelRows);
  ws['!dir'] = 'rtl';
  ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0 };
  ws['!margins'] = { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };

  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } }
  ];

  ws['!cols'] = [
    { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 12 }, { wch: 15 }, { wch: 8 }, 
    { wch: 25 }, { wch: 35 }, { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 5 },
  ];

  const borderEdges = { style: "thin", color: { rgb: "000000" } };
  const fullBorder = { top: borderEdges, bottom: borderEdges, left: borderEdges, right: borderEdges };
  
  for (let r = 0; r < excelRows.length; r++) {
    for (let c = 0; c < 12; c++) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      if (!ws[cellRef]) ws[cellRef] = { t: 's', v: '' };

      ws[cellRef].s = {
        font: { name: "Arial", sz: 12 },
        alignment: { horizontal: "center", vertical: "center", wrapText: true },
        border: fullBorder
      };

      if (r === 0) {
        ws[cellRef].s.font = { name: "Arial", sz: 18, bold: true };
        ws[cellRef].s.border = {};
      }
      
      if (r === 1) {
        ws[cellRef].s.font = { name: "Arial", sz: 14, italic: true };
        ws[cellRef].s.border = {};
      }

      if (r === 3) {
        ws[cellRef].s.font = { name: "Arial", sz: 12, bold: true, color: { rgb: "FFFFFF" } };
        ws[cellRef].s.fill = { fgColor: { rgb: "333333" } };
      }
      
      if (r === excelRows.length - 1) {
         ws[cellRef].s.font = { name: "Arial", sz: 12, bold: true };
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "كشف شحنات مجمع");

  XLSX.writeFile(wb, `FriendsWear_Batch_${getBatchName()}_${new Date().getTime()}.xlsx`);
  
  return true;
}
