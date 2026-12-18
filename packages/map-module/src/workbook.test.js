// @vitest-environment jsdom
import {describe,expect,it} from 'vitest';
import {strToU8,zipSync} from 'fflate';
import {normalizeLaborSheet,parseXlsxWorkbook} from './workbook.js';

function makeWorkbook({operationId=false}={}) {
  const headers=['ID_UNICO','Finca','Número Lote','Fecha','Tratamiento',...(operationId?['ID_OPERACION']:[])];
  const shared=[...headers,'0181501','018','1501','Preemergente','OP-01'];
  const index=new Map(shared.map((value,i)=>[value,i]));
  const cell=(column,row,value)=>`<c r="${column}${row}" t="s"><v>${index.get(value)}</v></c>`;
  const columns=['A','B','C','D','E',...(operationId?['F']:[])];
  const rows=[
    `<row r="1">${headers.map((value,i)=>cell(columns[i],1,value)).join('')}</row>`,
    `<row r="2">${['0181501','018','1501'].map((value,i)=>cell(columns[i],2,value)).join('')}<c r="D2"><v>46294</v></c>${cell('E',2,'Preemergente')}${operationId?cell('F',2,'OP-01'):''}</row>`,
    '<row r="3"><c r="A3" t="inlineStr"><is><t>0181501</t></is></c><c r="D3"><v>46295</v></c></row>',
    '<row r="10"/>',
  ];
  const sheet=zipSync({
    '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'xl/workbook.xml':strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dron" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>'),
    'xl/sharedStrings.xml':strToU8(`<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map(value=>`<si><t>${value}</t></si>`).join('')}</sst>`),
    'xl/worksheets/sheet1.xml':strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`),
  });
  return new File([sheet],'labores.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

describe('Excel labor importer',()=>{
  it('reads shared and inline strings, converts Excel dates and skips blank rows',async()=>{
    const workbook=await parseXlsxWorkbook(makeWorkbook());
    expect(workbook.sheets[0].name).toBe('Dron');
    expect(workbook.sheets[0].rows).toHaveLength(2);
    expect(workbook.sheets[0].rows[0].values).toMatchObject({'ID_UNICO':'0181501','Fecha':'2026-09-29'});
    expect(workbook.sheets[0].rows[1].values['ID_UNICO']).toBe('0181501');
    const normalized=normalizeLaborSheet(workbook.sheets[0],{sourceId:'office-drone',sourceType:'drone'});
    expect(normalized.events).toHaveLength(2);
    expect(normalized.events[0]).toMatchObject({id_unico:'0181501',labor_type:'drone',operation_key:'row:2'});
    expect(normalized.errors).toHaveLength(0);
  });
  it('reuses an explicit operation ID when the sheet has one',async()=>{
    const workbook=await parseXlsxWorkbook(makeWorkbook({operationId:true}));
    const normalized=normalizeLaborSheet(workbook.sheets[0],{sourceId:'office-drone',sourceType:'drone'});
    expect(normalized.events[0].operation_key).toBe('operation:OP-01');
  });
});
