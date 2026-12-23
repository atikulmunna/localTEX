import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PdfPreview} from '../src/PdfPreview';
import type {SyncPoint} from '../src/types';
import {textPdf} from './text-pdf';
import 'pdfjs-dist/web/pdf_viewer.css';
import '../src/styles.css';
const fixturePdf=()=>textPdf([[{x:60,y:102,size:24,text:'A real PDF preview'}],[{x:60,y:102,size:24,text:'The second page'}]]);
function Harness(){
  const [point,setPoint]=useState<SyncPoint|null>(null);const [stale,setStale]=useState(false);const [data,setData]=useState<Uint8Array|null>(fixturePdf);
  return <main style={{height:'100vh',display:'flex',flexDirection:'column'}}><nav><button onClick={()=>setStale(true)}>Mark stale</button><button onClick={()=>setData(fixturePdf())}>Rebuild PDF</button><output aria-label="Inverse position">{point?`${point.page}:${point.x}:${point.y}`:''}</output></nav><PdfPreview data={data} stale={stale} onInverse={setPoint} onExport={()=>{}}/></main>;
}
createRoot(document.getElementById('root')!).render(<Harness/>);
