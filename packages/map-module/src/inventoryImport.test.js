import { describe, expect, it } from 'vitest';
import { compareInventory, inventoryCrsOptions, validateInventoryLayer } from './inventoryImport.js';

const outer=[[-65,-26],[-64.99,-26],[-64.99,-26.01],[-65,-26.01],[-65,-26]];
const hole=[[-64.998,-26.002],[-64.997,-26.002],[-64.997,-26.003],[-64.998,-26.003],[-64.998,-26.002]];
const polygon={type:'Polygon',coordinates:[outer,hole]};
const island={type:'Polygon',coordinates:[[[-64.98,-26],[-64.979,-26],[-64.979,-26.001],[-64.98,-26.001],[-64.98,-26]]]};

describe('official inventory import validation',()=>{
  it('normalizes ID_UNICO headers independent of spaces, underscores and case and preserves text zeroes',()=>{
    const result=validateInventoryLayer({name:'lotes',features:[{type:'Feature',properties:{' id unico ':'001'},geometry:polygon}]});
    expect(result.valid).toBe(true);
    expect(result.idField).toBe(' id unico ');
    expect(result.rows[0]).toMatchObject({id_unico:'001',geometry:polygon});
    expect(result.rows[0].area_ha).toBeGreaterThan(0);
  });
  it('keeps Polygon holes and MultiPolygon islands intact and rejects duplicate identifiers per row',()=>{
    const multi={type:'MultiPolygon',coordinates:[polygon.coordinates,island.coordinates]};
    const result=validateInventoryLayer({features:[
      {properties:{ID_UNICO:'A'},geometry:multi},
      {properties:{ID_UNICO:'A'},geometry:island},
    ]});
    expect(result.valid).toBe(false);
    expect(result.rows[0].geometry).toEqual(multi);
    expect(result.rows[0].area_ha).toBeGreaterThan(0);
    expect(result.rows.map(row=>row.errors[0].code)).toEqual(['duplicate_id','duplicate_id']);
  });
  it('flags numeric identifiers and missing/non-WGS84 geometry without guessing',()=>{
    const result=validateInventoryLayer({features:[
      {properties:{ID_UNICO:1501},geometry:polygon},
      {properties:{ID_UNICO:'B'},geometry:{type:'Polygon',coordinates:[[[4500000,6200000],[4500010,6200000],[4500010,6200010],[4500000,6200010],[4500000,6200000]]] }},
    ]});
    expect(result.rows[0].warnings[0].code).toBe('numeric_id_format');
    expect(result.rows[1].errors[0].message).toContain('WGS84');
    expect(inventoryCrsOptions.some(option=>option.key==='EPSG_2007_3')).toBe(true);
    expect(inventoryCrsOptions.some(option=>option.key==='EPSG_1994_3')).toBe(true);
  });
  it('compares added, changed, unchanged and retired lots by stable ID_UNICO',()=>{
    const previous=[{id_unico:'A',geometry:polygon,attributes:{crop:'soja'}},{id_unico:'B',geometry:island,attributes:{crop:'maiz'}}];
    const incoming=[{id_unico:'A',geometry:polygon,attributes:{crop:'soja'}},{id_unico:'B',geometry:polygon,attributes:{crop:'maiz'}},{id_unico:'C',geometry:island,attributes:{}}];
    const diff=compareInventory(previous,incoming);
    expect(diff).toMatchObject({added:[{id_unico:'C'}],changed:[{current:{id_unico:'B'}}],same:[{current:{id_unico:'A'}}],retired:[]});
  });
});
