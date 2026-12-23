import{c as y,r as k,j as a}from"./index-C1Qqiype.js";import{b as j,a as u,u as v,c as C}from"./assignees-JltQsj4L.js";/**
 * @license lucide-react v0.546.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const U=[["path",{d:"M8 2v4",key:"1cmpym"}],["path",{d:"M16 2v4",key:"4m81vk"}],["rect",{width:"18",height:"18",x:"3",y:"4",rx:"2",key:"1hopcy"}],["path",{d:"M3 10h18",key:"8toen8"}]],M=y("calendar",U),n="__legacy";function _({value:s,websiteId:t,onChange:l,className:p,id:g,ariaLabel:h,disabled:m}){const o=k.useMemo(()=>j(t),[t]),i=u(s),c=!!s.assignedUserId&&o.some(e=>e.id===s.assignedUserId),r=!c&&!!i,x=c?s.assignedUserId:r?n:"";return a.jsxs("select",{id:g,"aria-label":h||"Assigned to",disabled:m,value:x,onClick:e=>e.stopPropagation(),onChange:e=>{const d=e.target.value;d!==n&&l(C(d))},className:p,children:[a.jsx("option",{value:"",children:"Unassigned"}),r&&a.jsx("option",{value:n,children:i}),o.map(e=>a.jsxs("option",{value:e.id,children:[v(e),e.title?` (${e.title})`:""]},e.id))]})}export{_ as A,M as C};
