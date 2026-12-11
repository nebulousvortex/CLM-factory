const playwright=require('@playwright/test');
module.exports={...playwright,chromium:{launch(options={}){return playwright.chromium.launch({...options,channel:process.env.CLM_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});}}};
