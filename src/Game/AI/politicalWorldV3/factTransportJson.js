/*! Strict JSON container representation decoding; never infer facts. */
export function parseUnambiguousContainer(source){
  const value=JSON.parse(source);
  // JSON.parse alone silently chooses the last duplicate object key.
  // Inspect the already validated token stream, including escaped keys,
  // before treating an encoded container as a lossless representation.
  const scopes=[];
  for(const token of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\]:,]/g)){
    const text=token[0];
    if(text==="{"||text==="[")scopes.push(text==="{"?new Set():null);
    else if(text==="}"||text==="]")scopes.pop();
    else if(text.startsWith('"')&&scopes.at(-1)&&/^\s*:/.test(source.slice(token.index+text.length))){
      const key=JSON.parse(text),scope=scopes.at(-1);
      if(scope.has(key))throw Error("Duplicate encoded fact key");
      scope.add(key);
    }
  }
  return value;
}
export function parseEncodedFactContainer(source,type){
      let parsed,suffix="";
      try{parsed=parseUnambiguousContainer(source);}
      catch{
        if(source.endsWith("}}")||source.endsWith("]}"))suffix="surplus-brace";
        else if(type==="object"&&source.endsWith("}]"))suffix="surplus-bracket";
        else if(source.endsWith("}`")||source.endsWith("]`"))suffix="surplus-backtick";
        else throw Error("Malformed encoded fact container");
        try{parsed=parseUnambiguousContainer(source.slice(0,-1));}catch{throw Error("Malformed encoded fact container");}
      }
  return {parsed,suffix};
}
