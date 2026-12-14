import {pointViewer} from './cloud.js';

const byId = id => document.getElementById(id);
const element = (tag,content) => {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  return node;
};
const get = async (url,format='json') => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`);
  return response[format]();
};
const binary = async url => new Float32Array(await get(url,'arrayBuffer'));
const number = new Intl.NumberFormat('zh-CN');
const metricPercent = new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:2});
const empty = new Float32Array();
const jointTypes = {revolute:'旋转关节',prismatic:'滑动关节'};
let viewer;
let viewerError;
try {
  viewer = pointViewer(byId('cloud'));
} catch (error) {
  viewerError = error.message;
}
let currentScene, currentJoints = [];
let sceneRequest = 0, jointRequest = 0;

function link(name,url) {
  const item = element('a',name);
  item.href = url;
  return item;
}

function options(select,entries) {
  select.replaceChildren(...entries.map(([value,label]) => new Option(label,value)));
}

function details(entries) {
  const list = element('dl');
  for (const [key,value] of entries) {
    list.append(element('dt',key),element('dd',value ?? '—'));
  }
  return list;
}

function table(headings,rows) {
  const shell = element('div');
  shell.className = 'scroller';
  const grid = element('table');
  const header = grid.createTHead().insertRow();
  for (const label of headings) {
    const heading = element('th',label);
    heading.scope = 'col';
    header.append(heading);
  }
  const body = grid.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().textContent = value ?? '—';
  }
  shell.append(grid);
  return shell;
}

function showError(error) {
  byId('error').hidden = false;
  byId('error').textContent = `加载失败 · ${error.message}`;
}

function renderMedia(joint) {
  const media = byId('media');
  media.replaceChildren();
  if (!joint || !byId('diagnostics').open) return;
  const base = currentScene.path;
  if (joint.video) {
    const video = element('video');
    video.controls = true;
    video.preload = 'none';
    video.src = `${base}/${joint.video}`;
    media.append(video);
  }
  const gallery = element('div');
  gallery.className = 'gallery';
  for (const image of joint.images) {
    const url = `${base}/${image}`;
    const name = image.split('/').pop();
    const figure = element('figure');
    const anchor = link('',url);
    const thumb = element('img');
    thumb.src = url;
    thumb.alt = name;
    thumb.loading = 'lazy';
    anchor.append(thumb);
    figure.append(anchor,element('figcaption',name));
    gallery.append(figure);
  }
  media.append(gallery);
}

function format(value) {
  if (Array.isArray(value)) return value.map(format).join(', ');
  return typeof value === 'number' ? String(Number(value.toPrecision(6))) : value;
}

async function showJoint() {
  const request = ++jointRequest;
  const joint = currentJoints[Number(byId('joint').value)];
  const target = byId('joint-data');
  viewer?.setJoint(null);
  renderMedia(joint);
  target.replaceChildren();
  if (!joint) return;
  const objectIds = joint.objects.map(object => object.id);
  const children = joint.objects.flatMap(object => object.children);
  target.append(
    details([
      ['估计状态',joint.success ? '拟合成功' : '拟合失败'],
      ['关节类型',jointTypes[joint.type] || joint.type],
      ['物体 ID',objectIds.length ? objectIds.join(', ') : (joint.candidateIds?.length ?
        `${joint.candidateIds.join(', ')}（诊断图候选）` : null)],
      ['子节点 ID',children.length ? children.join(', ') : null],
      ['交互帧',`${joint.start_idx}–${joint.end_idx}`],
      ['轴上一点',format(joint.position)],
      ['轴方向',format(joint.axis)],
      ['原始运动范围',format(joint.bounds)],
      ['运动标签',joint.motion_type],
      ['末帧状态',joint.last_observed_state],
      ['最大开合帧',joint.max_theta_frame_idx],
      ['拟合损失',format(joint.loss)],
    ]),
    link('原始关节模型 JSON',`${currentScene.path}/${joint.json}`)
  );
  if (!viewer || !joint.success || !byId('show-axis').checked) return;
  viewer.setJoint(joint);
  if (!joint.objects.length) return;
  const clouds = await Promise.all(joint.objects.map(object => binary(`${currentScene.path}/${object.points}`)));
  if (request !== jointRequest) return;
  const points = new Float32Array(clouds.reduce((count,cloud) => count+cloud.length,0));
  let offset = 0;
  for (const cloud of clouds) {
    points.set(cloud,offset);
    offset += cloud.length;
  }
  viewer.setJoint(joint,points);
}

async function showMoma(scene) {
  const request = ++sceneRequest;
  ++jointRequest;
  currentScene = scene;
  currentJoints = [];
  viewer?.setScene(empty);
  viewer?.setJoint(null);
  byId('joint').disabled = true;
  for (const id of ['joint-data','media','moma-downloads']) byId(id).replaceChildren();
  byId('cloud-status').textContent = viewerError || '正在加载点云…';
  const base = scene.path;
  byId('point-count').textContent = `预览 ${number.format(scene.preview)} 点 / 原始 ${number.format(scene.vertices)} 点 · 青色：旋转轴 · 橙色：滑动轴 · 黄色：关联物体`;
  byId('moma-downloads').append(
    link('下载原始 PLY',`${base}/cloud_partial_optim.ply`),
    link('场景图层级 JSON',`${base}/hierarchy.json`),
    link('交互片段 JSON',`${base}/pred_segments.json`),
    element('span',scene.groundTruthSegments ? '此场景使用标注交互片段。' : '此场景使用预测交互片段。')
  );
  const cloudRender = async () => {
    if (!viewer) return;
    try {
      const points = await binary(`${base}/cloud.bin`);
      if (request !== sceneRequest) return;
      viewer.setScene(points);
      byId('cloud-status').textContent = '';
    } catch (error) {
      if (request === sceneRequest) byId('cloud-status').textContent = error.message;
    }
  };
  const jointsRender = async () => {
    const joints = await get(`${base}/joints.json`);
    if (request !== sceneRequest) return;
    currentJoints = joints;
    options(byId('joint'),joints.map((joint,index) => [
      index,`片段 ${joint.id} · ${jointTypes[joint.type] || '估计失败'}`
    ]));
    byId('joint').disabled = !joints.length;
    byId('joint').value = joints.findIndex(joint => joint.success) >= 0 ?
      String(joints.findIndex(joint => joint.success)) : '0';
    await showJoint();
  };
  await Promise.all([cloudRender(),jointsRender()]);
}

function showFun(scene) {
  const metricLabels = {
    'Obj Recall':'节点 · 物体',
    'Fun Elements Recall':'节点 · 功能部件',
    'Overall Recall':'节点 · 总体',
    'Recall':'三元组 · 总体',
    'Object Recall':'三元组 · 物体',
    'Edge Recall':'三元组 · 关系'
  };
  const rows = scene.metrics.map(line => {
    const match = line.match(/^Top (\d+) (.+?): (?:([\d]+ \/ [\d]+) : )?(.*)$/);
    if (!match) return ['—',line,'—','—'];
    const [,k,metric,count,value] = match;
    const score = Number(value);
    return [k,metricLabels[metric] || metric,count,Number.isFinite(score) ? metricPercent.format(score) : value];
  });
  byId('metrics').replaceChildren(rows.length ? table(['Top K','指标','命中 / 总数','召回率'],rows) :
    element('p',`未生成评估结果 · 运行中止于 ${scene.stage || '未知阶段'}`));
  const edges = scene.edges.cfslam_funcgraph_edges;
  byId('edges').replaceChildren(edges?.length ? table(['节点 A','节点 B','边字段 3','功能描述'],edges) :
    element('p',edges ? '该场景的导出文件包含 0 条关系。' : '该场景没有导出关系文件。'));
  byId('fun-downloads').replaceChildren(link('场景评估与原始边字段 JSON',`data/fungraph/${scene.id}.json`));
}

async function init() {
  const {moma,fungraph} = await get('data/catalog.json');
  const total = field => moma.reduce((count,scene) => count+scene[field],0);
  byId('moma-summary').textContent = `${moma.length} 个场景 · ${total('segments')} 条估计记录 · ${total('revolute')} 个旋转关节 · ${total('prismatic')} 个滑动关节`;
  byId('fun-summary').textContent = `${fungraph.filter(scene => scene.status === 'DONE').length} / ${fungraph.length} 个场景完成评估`;
  options(byId('moma-scene'),moma.map((scene,index) => [index,`${scene.dataset} / ${scene.id.replace('scene_','')}`]));
  options(byId('fun-scene'),fungraph.map((scene,index) => [index,scene.id]));
  byId('moma-scene').addEventListener('change',event => showMoma(moma[Number(event.target.value)]).catch(showError));
  byId('fun-scene').addEventListener('change',event => showFun(fungraph[Number(event.target.value)]));
  for (const id of ['joint','show-axis']) byId(id).addEventListener('change',() => showJoint().catch(showError));
  byId('diagnostics').addEventListener('toggle',() => renderMedia(currentJoints[Number(byId('joint').value)]));
  byId('reset').addEventListener('click',() => viewer?.reset());
  showFun(fungraph[0]);
  await showMoma(moma[0]);
}

init().catch(showError);
