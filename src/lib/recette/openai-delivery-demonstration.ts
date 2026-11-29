/** Closed, opt-in reception profile. No provider, tool executor or authority. */
export const DELIVERY_DEMONSTRATION = {
  schema:'clara.delivery-demonstration.v1',
  readCapabilities:['github.repository.read','github.branch.list'],
} as const;
export type DeliveryDemonstration = typeof DELIVERY_DEMONSTRATION;
export const DEMONSTRATION_MAXIMUM_MICRO_USD=1_395_900;
// Filled from the exact body of prepared migration 034, not a runtime flag.
export const DEMONSTRATION_SQL_GUARD_SHA256='89754c96e45269b210e4bd1d1f0b2d1d62b6e8a243837e9e63de7e742a27ccad';

function canonical(v:unknown):string{
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  if(v&&typeof v==='object')return '{'+Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>JSON.stringify(k)+':'+canonical(x)).join(',')+'}';
  return JSON.stringify(v);
}
export function isDeliveryDemonstration(value:unknown):value is DeliveryDemonstration{
  return canonical(value)===canonical(DELIVERY_DEMONSTRATION);
}
/** Only the existing native selector function; never hosted/billable API tools.
 * Its capability enum can be narrowed by actual native grants, never enlarged.
 * Execution still revalidates native authority/audit outside this financial gate.
 */
export function approvedBuilderReadTool(tools:unknown):boolean{
  if(!Array.isArray(tools)||tools.length!==1)return false;
  const t=tools[0];
  if(!t||typeof t!=='object'||Array.isArray(t))return false;
  const ids=t.parameters?.properties?.capabilityId?.enum;
  if(!Array.isArray(ids)||!ids.length||ids.length>2||new Set(ids).size!==ids.length||
    !ids.every((id:unknown)=>DELIVERY_DEMONSTRATION.readCapabilities.some(allowed=>id===allowed)))return false;
  return canonical(t)===canonical({
    type:'function',name:'clara_connector_read',strict:true,
    description:'Request exactly one already authorized provider READ through the Clara native Connector Builder.',
    parameters:{type:'object',properties:{capabilityId:{type:'string',enum:ids},
      inputJson:{type:'string',description:'JSON object of provider-specific READ arguments, without identity, tokens or connection identifiers.'}},
      required:['capabilityId','inputJson'],additionalProperties:false},
  });
}
