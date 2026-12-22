// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useEffect, useState } from "react";
import { adminRequest as request } from "@/lib/bank/api";
import ReviewBatch from "./ReviewBatch";
type Generated = {questions: Array<{part:number;prompt:string;options:Array<{key:string;text:string}>;correctKey:string;explanation:string;category?:string|null}>;passage:null | {title:string;documents:Array<{title:string;kind:string;body:string[]}>};cost:{inputTokens:number;outputTokens:number;cacheHitTokens:number;estimatedUsd:number;ratePeriod:string;model:string;priceReference:string};notice:string};
/** Génération d'un petit lot de questions, relu puis publié à la main. */
export default function StudioTab({publicationConfigured}:{publicationConfigured:boolean}){
const [error,setError]=useState("");const [published,setPublished]=useState(false);const [reviewed,setReviewed]=useState(false);
const [part,setPart]=useState(5);const [kind,setKind]=useState("grammar");const [difficulty,setDifficulty]=useState(2);const [quantity,setQuantity]=useState(5);const [topic,setTopic]=useState("Vie professionnelle");const [generationStage,setGenerationStage]=useState("");const [generationMessage,setGenerationMessage]=useState("");const [elapsed,setElapsed]=useState(0);const [startTime,setStartTime]=useState<number|null>(null);const [busy,setBusy]=useState(false);const [result,setResult]=useState<Generated|null>(null);
useEffect(()=>{if(startTime===null)return;const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-startTime)/1000)),1000);return()=>window.clearInterval(timer);},[startTime]);
async function generate(){
 setError("");setBusy(true);setResult(null);setPublished(false);setReviewed(false);setGenerationStage("preparing");setGenerationMessage("Connexion au générateur…");setElapsed(0);setStartTime(Date.now());
 try{
   const response=await fetch("/api/admin?action=generate-stream",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({part,kind,difficulty,quantity,topic})});
   if(!response.ok){const failure=await response.json().catch(()=>({error:"Service inaccessible"}));throw new Error(failure.error||"Erreur de génération");}
   if(!response.body)throw new Error("Votre navigateur ne permet pas de suivre la génération.");
   const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",completed=false;
   while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split("\n");buffer=lines.pop()||"";
     for(const line of lines){if(!line.trim())continue;const event=JSON.parse(line);
       if(event.type==="status"){setGenerationStage(event.stage);setGenerationMessage(event.message);}
       if(event.type==="result"){setResult(event.data as Generated);setGenerationStage("completed");setGenerationMessage("Lot généré : prêt pour votre relecture");completed=true;}
       if(event.type==="error")throw new Error(event.message);
     }
   }
   if(!completed)throw new Error("La génération s'est terminée sans résultat.");
 }catch(e){setGenerationStage("failed");setGenerationMessage("Génération interrompue");setError(String(e instanceof Error?e.message:e));}
 finally{setBusy(false);setStartTime(null);}
}
async function publish(){if(!result||published)return;setBusy(true);setError("");try{await request("publish",{part,difficulty,questions:result.questions,passage:result.passage});setPublished(true);}catch(e){setError(String(e instanceof Error?e.message:e));}finally{setBusy(false);}}
function download(){if(!result)return;const blob=new Blob([JSON.stringify({questions:result.questions,passage:result.passage,metadata:{...result.cost,generatedAt:new Date().toISOString(),reviewStatus:"draft"}},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="lexora-brouillon-"+Date.now()+".json";a.click();URL.revokeObjectURL(url);}
return <>
<section className="lexora-card" style={{display:"grid",gap:20}}><h2 style={{marginBottom:0}}>Générer un nouveau lot</h2>
<div className="lexora-admin-grid"><label>Partie<select value={part} onChange={e=>{const x=Number(e.target.value);setPart(x);setKind(x===5?"grammar":"email");}} className="lexora-admin-input"><option value={5}>Partie 5 · Phrases à trous</option><option value={6}>Partie 6 · Textes à trous</option><option value={7}>Partie 7 · Compréhension</option></select></label><label>Type<select value={kind} onChange={e=>setKind(e.target.value)} className="lexora-admin-input">{(part===5?[["grammar","Grammaire"],["vocabulary","Vocabulaire"]]:[["email","E-mail"],["memo","Note interne"],["article","Article"],["schedule","Planning"],["notice","Annonce"]]).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
<label>Difficulté<select value={difficulty} onChange={e=>setDifficulty(Number(e.target.value))} className="lexora-admin-input"><option value={1}>Facile</option><option value={2}>Intermédiaire</option><option value={3}>Avancé</option></select></label><label>Nombre de questions (1 à 20)<input type="number" min={1} max={20} className="lexora-admin-input" value={quantity} onChange={e=>setQuantity(Number(e.target.value))}/></label></div>
<label>Thème / consigne<input className="lexora-admin-input" maxLength={120} value={topic} onChange={e=>setTopic(e.target.value)} placeholder="Ex : Ressources humaines, voyage, réunion"/></label>
<p className="lexora-subtle">La génération est payante. Après l'appel, vous verrez la consommation de tokens et le coût estimé en dollars. Les questions resteront en brouillon jusqu'à validation manuelle.</p>
<button type="button" className="lexora-primary" disabled={busy||quantity<1||quantity>20} onClick={generate}>{busy?"Génération en cours…":"Générer les questions →"}</button>
{generationStage&&<div className="lexora-generation-status" role="status" aria-live="polite">
 <div className="lexora-actions"><strong>Suivi de la génération</strong><span className="lexora-subtle">{elapsed}s écoulées</span></div>
 <p className="lexora-muted">{generationMessage}</p>
 <ol>{[["preparing","Préparation"],["checking","Vérification des paramètres"],["request_sent","L'IA génère le contenu"],["response_received","Analyse de la réponse"],["validated","Vérification du format"],["completed","Terminé"]].map(([step,label],index,all)=>{
 const current=all.findIndex(([id])=>id===generationStage);const completed=generationStage==="completed"||current>index;
 return <li key={step} className={completed?"done":generationStage===step?"active":""}><span>{completed?"✓":index+1}</span>{label}</li>})}</ol>
 {busy&&<p className="lexora-subtle">L'IA ne transmet pas de pourcentage d'avancement par question. Le temps affiché est réel ; les étapes évoluent à la réception des événements du serveur.</p>}
 </div>}
</section>
{result&&<section className="lexora-card" style={{marginTop:20}}><div className="lexora-actions"><h2>Résultat du lot</h2><div style={{display:"flex",gap:9,flexWrap:"wrap"}}><button className="lexora-secondary" onClick={download}>Télécharger JSON ↓</button><button className="lexora-primary" disabled={busy||published||!publicationConfigured||!reviewed||result.questions.length===0} onClick={publish}>{published?"Publié ✓":"Valider et enregistrer dans Supabase"}</button></div></div><div className="lexora-stats" style={{margin:"18px 0"}}><div><p className="lexora-statlabel">Questions créées</p><strong>{result.questions.length}</strong></div><div><p className="lexora-statlabel">Tokens entrée / sortie</p><strong>{result.cost.inputTokens} / {result.cost.outputTokens}</strong></div><div><p className="lexora-statlabel">Coût estimé API</p><strong>${result.cost.estimatedUsd.toFixed(6)} USD</strong></div></div><p className="lexora-subtle">Modèle {result.cost.model} · {result.cost.ratePeriod==="peak"?"tarif heures de pointe":"tarif heures creuses"} · <a href={result.cost.priceReference} target="_blank" rel="noreferrer">Tarifs officiels</a>. Estimation basée sur les tokens facturés et le tarif publié, hors éventuelles taxes ou ajustements.</p><ReviewBatch part={part} result={result} onChange={setResult} disabled={busy||published} reviewed={reviewed} onReviewedChange={setReviewed}/><p className="lexora-notice">Rien n'est publié automatiquement : modifiez les questions si besoin, cochez la relecture, puis publiez. La publication nécessite une clé Supabase privée sur le serveur.</p></section>}
{error&&<p className="lexora-notice" role="alert">{error}</p>}
</>;
}
