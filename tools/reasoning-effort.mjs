// Reasoning parameters are provider-specific. The generic protocol uses service defaults.
export const effortOptions=()=>({efforts:[]})
export const effortFor=()=>'default'
export function withReasoningEffort(value,run){
 if(value&&value!=='default')throw Error('当前兼容接口只支持服务默认推理强度')
 return run()
}
