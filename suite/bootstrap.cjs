"use strict";
const {Plugin}=require("obsidian");
const language=require("./language.cjs");

// The vault only becomes available at construction. Initialize before importing
// the catalogue: form definitions and command names are built at module scope.
module.exports=class ThreadmarkLoader extends Plugin{
  constructor(app,manifest){
    language.english=language.resolve(app);
    const LocalizedPlugin=require("./entry.cjs");
    return new LocalizedPlugin(app,manifest);
  }
};
