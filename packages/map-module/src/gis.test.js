// @vitest-environment jsdom
import {describe,it,expect} from 'vitest';
import {gisFeatures,importGisFile,polygonKmz} from './gis.js';
import {unzipSync,strToU8,strFromU8,zipSync} from 'fflate';
const kmlSource='<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Lote KML</name><ExtendedData><Data name="Cultivo"><value>Soja</value></Data><Data name="ID_UNICO"><value>LOTE-123</value></Data></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>-65,-26,0 -64.99,-26,0 -64.99,-26.01,0 -65,-26.01,0 -65,-26,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>';
const polygon={type:'Polygon',coordinates:[[[-65,-26],[-64.99,-26],[-64.99,-26.01],[-65,-26.01],[-65,-26]]]};
describe('GIS functions',()=>{
 it('imports GeoJSON with attributes and longitude/latitude order',()=>{const [feature]=gisFeatures({type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Lote test',crop:'Soja'},geometry:polygon}]});expect(feature).toMatchObject({kind:'parcel',name:'Lote test',description:'crop: Soja'});expect(feature.geometry.coordinates[0][0]).toEqual([-65,-26]);expect(feature.area_ha).toBeGreaterThan(1);});
 it('imports KML and KMZ layers while preserving ID_UNICO',async()=>{const kmlFile=new File([kmlSource],'test.kml'),kmzFile=new File([zipSync({'doc.kml':strToU8(kmlSource)})],'test.kmz');expect((await importGisFile(kmlFile))[0]).toMatchObject({name:'Lote KML',ID_UNICO:'LOTE-123'});expect((await importGisFile(kmzFile))[0]).toMatchObject({name:'Lote KML',ID_UNICO:'LOTE-123'});});
 it('exports polygon geometry, area and ID_UNICO as KMZ',async()=>{const file=polygonKmz({name:'Lote',description:'Cultivo soja',ID_UNICO:'LOTE-123',geometry:polygon});expect(file.type).toBe('application/vnd.google-earth.kmz');const zip=unzipSync(new Uint8Array(await file.arrayBuffer()));const kml=strFromU8(zip['doc.kml']);expect(kml).toContain('Superficie (ha)');expect(kml).toContain('ID_UNICO');expect(kml).toContain('LOTE-123');expect(kml).toContain('-65,-26,0');});
});
