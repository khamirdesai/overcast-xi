const gates = [
 ['Distance Gate','≤ 3.00 km','Reject links beyond the monitor radius.','DoD 4 · 3.00 vs 3.01 km'],
 ['Freshness Gate','≤ 120m','Exclude observations older than two hours at issue.','DoD 4 · 120 vs 121 min'],
 ['Shared Monitor Dedupe','site_1434','Pitampura and Ashok Vihar share one Wazirpur reading per hour.','DoD 2 · uniqueStationHours'],
 ['Runner-Up Sensitivity','≤ 0.25 km','Check if the alternate monitor reverses the ranking.','Compare · alternateReferenceSummary.flipsOrdering'],
 ['Causal Clock & Delay Bounds','60m','Use only readings available by the 09:00 issue.','DoD 6 · 08:00 cutoff / delaySensitivity'],
 ['Nov Conformal Screen','T = 122.8 + 5','Require a gain above November’s threshold plus the practical margin.','Evaluation · novemberCalibration.thresholdT'],
 ['Published DDA Closures','Mon / Wed','Apply the published closure day for each complex.','Snapshot · eligibleGrounds.excludedWeekdays'],
 ['Spatial Proxy Agreement','2024 · 75.4%','Compare preferred hours at the hidden and stand-in monitors.','Spatial · fullYear2024.preferredHourAgreementPct']
]
export function RulesView(){
 return <main className="edition rules"><h1>Rules behind the call</h1>
   <div>{gates.map(([name,value,body,test])=><article key={name}>
     <header><code>{value}</code><span className="tag">VERIFIED</span></header>
     <h2>{name}</h2>{body}<small>Check · {test}</small>
   </article>)}</div>
 </main>
}
