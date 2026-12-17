const steps=['Live CAMS + OSRM','Shared Monitor Tie','Outage Gate','26 Dec 3D Dispersion','Model Arena & AWS IAM']
export function JudgeTourBar({step,go,system}:{step:number,go:(n:number)=>void,system:()=>void}){
 return <nav className="judge" aria-label="Judge Tour"><strong aria-live="polite">{step+1}/5 · {steps[step]}</strong>{step===4&&<button onClick={system}>Inspect IAM</button>}<button disabled={!step} onClick={()=>go(step-1)}>Prev</button><button disabled={step===4} onClick={()=>go(step+1)}>Next</button><button onClick={()=>go(-1)}>Exit</button></nav>
}
