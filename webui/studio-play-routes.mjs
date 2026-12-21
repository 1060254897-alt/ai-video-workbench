import { recipeDoc, saveRecipe, productionState } from '../tools/studio-confirmation.mjs'
export async function handlePlay({method,p,q,b,res,req,json},store,serveMedia){
  if(p==='/api/studio/project/recipe' && method==='POST'){
    const project=saveRecipe(store,b)
    json({project:{...project,production:productionState(project)}});return true
  }
  if(p==='/api/studio/project/recipe' && method==='GET'){
    const project=store.getProject(q.get('id'))
    if(!project.recipe)throw Error('项目没有制作单')
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="recipe.json"'})
    res.end(recipeDoc(project));return true
  }
  if(!p.startsWith('/api/studio/play/'))return false
  json({error:'共享版未提供专用玩法母版'},501);return true
}
