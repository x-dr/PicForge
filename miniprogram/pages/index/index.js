const { stitch, transform } = require('../../utils/core');
const { call, inspect, render, discard, errorText } = require('../../utils/render');
const modes = ['stitch','watermark','transform','convert','batch'];
const colors = ['#ffffff','#000000','#6658da','#f7f8fc'];
const layouts = ['vertical','horizontal','grid'];
const ratios = ['free','1:1','4:3','3:4','16:9','9:16'];
const formats = ['jpg','png'];
const defaults = {
  layout:'vertical',size:1000,gap:8,padding:0,columns:3,cover:false,transparent:false,
  background:'#ffffff',format:'jpg',quality:85,crop:false,ratio:'free',x:0,y:0,cropWidth:100,cropHeight:100,
  resize:false,width:1200,height:1200,lockAspect:true,rotation:0,flipX:false,flipY:false,
  addMark:false,kind:'text',text:'© 我的作品',markSize:5,opacity:60,angle:0,position:8,tile:false,
  spacing:12,margin:4,color:'#ffffff'
};
Page({
  data: {
    modes, mode:'stitch', modeNames:['拼接','水印','编辑','转换','批量'], assets:[], active:0, results:[], errors:[],
    busy:false, progress:'', settings:{...defaults}, logo:null, colors,
    layoutNames:['纵向','横向','宫格'], ratios, formats:['JPEG','PNG'], rotations:[0,90,180,270],
    positions:['左上','中上','右上','左中','居中','右中','左下','中下','右下'],
    layoutIndex:0,ratioIndex:0,formatIndex:0,rotationIndex:0,backgroundIndex:0,colorIndex:0
  },
  onReady() {
    wx.createSelectorQuery().select('#output').fields({node:true,size:true}).exec(res => {
      this.canvas = res && res[0] && res[0].node;
      if (!this.canvas) this.setData({errors:['当前微信环境不支持 Canvas 2D']});
    });
  },
  onUnload() { this.cancelled = true; this.disposed = true; this.clearFiles(); },
  clearFiles() { this.data.results.forEach(r => discard(r.path)); },
  clearResults() { if(this.data.busy)return; this.clearFiles(); this.setData({results:[]}); },
  mode(e) { if (!this.data.busy) this.setData({mode:e.currentTarget.dataset.mode}); },
  change(e) { if(this.data.busy)return; const key=e.currentTarget.dataset.key; this.setData({['settings.'+key]:e.detail.value}); },
  picker(e) {
    if(this.data.busy)return;
    const key=e.currentTarget.dataset.key, i=Number(e.detail.value);
    const values={layout:layouts,ratio:ratios,format:formats,rotation:[0,90,180,270],background:colors,color:colors,position:[0,1,2,3,4,5,6,7,8],kind:['text','image']};
    if(values[key] && values[key][i]!==undefined) this.setData({['settings.'+key]:values[key][i],[key+'Index']:i});
  },
  async choose(e) {
    if(this.data.busy)return;
    const logo=e.currentTarget.dataset.logo==='yes';
    const count=logo?1:Math.min(9,20-this.data.assets.length);
    if(count<1){wx.showToast({title:'最多 20 张图片',icon:'none'});return;}
    this.setData({busy:true,progress:'正在选择和检查图片',errors:[]});
    const errors=[], assets=this.data.assets.slice();
    let total=assets.reduce((n,a)=>n+a.size,0);
    try {
      const chosen=await call(wx.chooseMedia,{count,mediaType:['image'],sourceType:['album','camera'],sizeType:['original']});
      for(const item of chosen.tempFiles){
        if(this.disposed)break;
        try {
          const img=await inspect(item.tempFilePath,item.size);
          if(logo){this.setData({logo:img});break;}
          if(total+img.size>100*1024*1024)throw Error('素材累计超过 100 MiB');
          total+=img.size;assets.push(img);
        } catch(err){errors.push(errorText(err));}
      }
      if(!this.disposed)this.setData({assets,errors});
    } catch(err){if(!this.disposed&&!/cancel/i.test(errorText(err)))this.setData({errors:[errorText(err)]});}
    finally{if(!this.disposed)this.setData({busy:false,progress:''});}
  },
  select(e){if(!this.data.busy)this.setData({active:Number(e.currentTarget.dataset.index)});},
  remove(e){
    if(this.data.busy)return;
    const i=Number(e.currentTarget.dataset.index),assets=this.data.assets.filter((_,j)=>i!==j);
    this.setData({assets,active:Math.min(this.data.active,Math.max(0,assets.length-1))});
  },
  move(e){
    if(this.data.busy)return;
    const i=Number(e.currentTarget.dataset.index),j=i+Number(e.currentTarget.dataset.step),a=this.data.assets.slice();
    if(j<0||j>=a.length)return;
    [a[i],a[j]]=[a[j],a[i]];this.setData({assets:a,active:j});
  },
  cancel(){this.cancelled=true;this.setData({progress:'正在取消，已成功的结果将保留'});},
  async generate(){
    if(this.data.busy)return;
    if(!this.canvas||!this.data.assets.length){this.setData({errors:['请选择图片并确认 Canvas 可用']});return;}
    const mode=this.data.mode,s={...this.data.settings,mode},assets=this.data.assets.slice(),logo=this.data.logo;
    const active=assets[this.data.active]||assets[0],single=mode==='transform';
    const items=mode==='stitch'?[assets]:single?[active]:assets;
    const wm=mode==='watermark'||(mode==='batch'&&s.addMark)?{...s,logo}:null;
    this.cancelled=false;
    const check=()=>{if(this.cancelled||this.disposed)throw Error('已取消');};
    this.clearFiles();this.setData({results:[],errors:[],busy:true,progress:'正在生成'});
    const results=[],errors=[];let bytes=0;
    try{
      for(let i=0;i<items.length;i++){
        if(this.cancelled||this.disposed)break;
        this.setData({progress:'生成 '+(i+1)+' / '+items.length});
        try {
          const plan=mode==='stitch'?stitch(items[i],s):transform(items[i],mode==='transform'||mode==='batch'?s:{});
          const out=await render(this.canvas,plan,s,wm,check);
          if(this.cancelled||this.disposed){discard(out.path);break;}
          if(bytes+out.size>32*1024*1024){discard(out.path);throw Error('结果累计超过 32 MiB，请分批生成');}
          bytes+=out.size;results.push({...out,label:'结果 '+(i+1),kb:Math.ceil(out.size/1024)});
          this.setData({results:results.slice()});
        }catch(err){if(this.cancelled||this.disposed)break;errors.push('第 '+(i+1)+' 项：'+errorText(err));}
      }
    }finally{
      if(!this.disposed)this.setData({busy:false,progress:this.cancelled?'已取消，保留成功结果':'生成结束',errors});
    }
  },
  preview(e){const url=e.currentTarget.dataset.path;wx.previewImage({current:url,urls:this.data.results.map(r=>r.path)});},
  async save(e){
    if(this.data.busy)return;
    const path=e.currentTarget.dataset.path;
    try{await call(wx.saveImageToPhotosAlbum,{filePath:path});wx.showToast({title:'已保存',icon:'success'});}
    catch(err){wx.showModal({title:'保存失败',content:errorText(err)+'。如未授权，请在微信设置中允许保存到相册后重试。',confirmText:'打开设置',success:r=>{if(r.confirm)wx.openSetting({});}});}
  }
});
