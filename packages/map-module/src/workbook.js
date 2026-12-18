import { strFromU8, unzipSync } from 'fflate';

const normalizeHeader=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('en').replace(/[\s_\-]+/g,'');
const findAll=(node,name)=>Array.from(node?.getElementsByTagName('*')||[]).filter(element=>element.localName===name);
const textOf=node=>Array.from(node?.getElementsByTagName('*')||[]).filter(element=>element.localName==='t').map(element=>element.textContent||'').join('');
const columnIndex=reference=>{let value=0;for(const c of String(reference||'').replace(/\d/g,'').toUpperCase())value=value*26+c.charCodeAt(0)-64;return value-1;};

function parseXml(bytes,label) {
  const document=new DOMParser().parseFromString(strFromU8(bytes),'application/xml');
  if(document.querySelector('parsererror'))throw new Error(`No se pudo leer el XML ${label} del Excel.`);
  return document;
}

function resolveSheetTarget(target) {
  const normalized=String(target||'').replace(/\\/g,'/');
  const parts=[];
  for(const part of (normalized.startsWith('/')?normalized.slice(1):`xl/${normalized}`).split('/')){
    if(!part||part==='.')continue;
    if(part==='..')parts.pop();else parts.push(part);
  }
  return parts.join('/');
}

export async function parseXlsxWorkbook(file) {
  if(file.size>25*1024*1024)throw new Error('La planilla debe pesar 25 MB o menos.');
  const entries=unzipSync(new Uint8Array(await file.arrayBuffer()));
  if(!entries['xl/workbook.xml'])throw new Error('El archivo no parece ser un libro XLSX válido.');
  const workbook=parseXml(entries['xl/workbook.xml'],'del libro'),relsDoc=parseXml(entries['xl/_rels/workbook.xml.rels'],'de relaciones'),
    rels=new Map(findAll(relsDoc,'Relationship').map(node=>[node.getAttribute('Id'),resolveSheetTarget(node.getAttribute('Target'))]));
  const shared=entries['xl/sharedStrings.xml']?findAll(parseXml(entries['xl/sharedStrings.xml'],'de textos compartidos'),'si').map(textOf):[];
  const sheets=findAll(workbook,'sheet'),result=[];
  for(const sheet of sheets) {
    const name=sheet.getAttribute('name')||`Hoja ${result.length+1}`,relId=sheet.getAttribute('r:id')||sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'),path=rels.get(relId);
    if(!path||!entries[path]){result.push({name,rows:[],errors:['No se encontró el XML de esta hoja.']});continue;}
    const doc=parseXml(entries[path],`de la hoja ${name}`),rows=[];
    for(const rowNode of findAll(doc,'row')) {
      const values=[];
      for(const cell of findAll(rowNode,'c')) {
        const index=columnIndex(cell.getAttribute('r')),type=cell.getAttribute('t'),v=findAll(cell,'v')[0];let value='';
        if(type==='inlineStr')value=textOf(findAll(cell,'is')[0]);
        else if(v){value=v.textContent||'';if(type==='s')value=shared[Number(value)]??'';else if(type==='b')value=value==='1';}
        values[index]=value;
      }
      if(values.some(value=>value!==undefined&&value!==''))rows.push({sourceRowNumber:Number(rowNode.getAttribute('r'))||rows.length+1,values});
    }
    const headerIndex=rows.findIndex(row=>row.values.some(value=>String(value??'').trim()));
    if(headerIndex<0){result.push({name,rows:[],errors:[]});continue;}
    const headers=rows[headerIndex].values.map(value=>String(value??'').trim());
    const mapped=rows.slice(headerIndex+1).map(row=>({sourceRowNumber:row.sourceRowNumber,values:Object.fromEntries(headers.flatMap((header,index)=>header?[[header,normalizeCell(row.values[index],header)]]:[]))})).filter(row=>Object.values(row.values).some(value=>value!==''&&value!=null));
    result.push({name,headers,rows:mapped,errors:[]});
  }
  return {name:file.name,sheets:result};
}

function normalizeCell(value,header) {
  if(value==null||value==='')return '';
  if(typeof value==='boolean')return value;
  const number=Number(value),name=normalizeHeader(header);
  if(Number.isFinite(number)&&/^(fecha|date|fechadelabor|fechaaplicacion)$/.test(name)&&number>20000&&number<100000) {
    const millis=Date.UTC(1899,11,30)+number*86400000;
    return new Date(millis).toISOString().slice(0,10);
  }
  return value;
}

export function normalizeLaborSheet(sheet,{sourceId,sourceType='drone',fieldMap={}}={}) {
  if(!sheet?.rows?.length)return {events:[],errors:[{sourceRowNumber:0,message:'La hoja no contiene filas con datos.'}],warnings:[]};
  const normalized=new Map((sheet.headers||Object.keys(sheet.rows[0].values)).map(header=>[normalizeHeader(header),header]));
  const field=(explicit,aliases)=>explicit||aliases.map(key=>normalized.get(normalizeHeader(key))).find(Boolean)||null;
  const idField=field(fieldMap.id,['ID_UNICO','ID UNICO']),dateField=field(fieldMap.date,['Fecha','Fecha de labor','Date']),
    operationField=field(fieldMap.operationId,['ID_OPERACION','ID OPERACION','Operation ID']),typeField=field(fieldMap.type,['Tipo de labor','Labor','Operación']);
  const errors=[],warnings=[],events=[];
  if(!idField)errors.push({sourceRowNumber:0,message:'No se encontró ID_UNICO. Elegí el campo que contiene el identificador del lote.'});
  if(!dateField)errors.push({sourceRowNumber:0,message:'No se encontró una columna de fecha.'});
  for(const row of sheet.rows) {
    const values=row.values,idRaw=idField?values[idField]:null,id=idRaw==null?'':String(idRaw).trim(),dateRaw=dateField?values[dateField]:null,date=dateRaw==null?'':String(dateRaw).trim();
    const rowErrors=[];
    if(!id)rowErrors.push('ID_UNICO vacío.');
    if(!date||!Number.isFinite(Date.parse(date)))rowErrors.push('Fecha vacía o inválida.');
    if(typeof idRaw==='number')warnings.push({sourceRowNumber:row.sourceRowNumber,message:'ID_UNICO leído como número; no es posible reconstruir ceros iniciales que el Excel haya perdido.'});
    if(rowErrors.length){errors.push({sourceRowNumber:row.sourceRowNumber,message:rowErrors.join(' ')});continue;}
    const eventType=String(typeField?values[typeField]:sourceType||'').trim()||sourceType;
    const idOperation=operationField?String(values[operationField]??'').trim():'';
    events.push({source_id:sourceId,sheet_name:sheet.name,source_row:row.sourceRowNumber,source_operation_id:idOperation||null,operation_key:idOperation?`operation:${idOperation}`:`row:${row.sourceRowNumber}`,id_unico:id,occurred_on:date.slice(0,10),labor_type:eventType,attributes:{...values},planned_area_ha:null,executed_area_ha:null});
  }
  return {events,errors,warnings,fieldMap:{id:idField,date:dateField,type:typeField,operationId:operationField}};
}

export function stableWorkbookFingerprint(rows) {
  return JSON.stringify(rows.map(row=>Object.keys(row).sort().map(key=>[key,row[key]])));
}
