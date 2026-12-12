import{c as y,r as k,j as n}from"./index-DkGzG4uD.js";import{b as j,a as v,c as C}from"./assignees-BB56Jaot.js";/**
 * @license lucide-react v0.546.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const U=[["path",{d:"M8 2v4",key:"1cmpym"}],["path",{d:"M16 2v4",key:"4m81vk"}],["rect",{width:"18",height:"18",x:"3",y:"4",rx:"2",key:"1hopcy"}],["path",{d:"M3 10h18",key:"8toen8"}]],M=y("calendar",U),a="__legacy";function _({value:s,websiteId:t,onChange:l,className:p,id:g,ariaLabel:m,disabled:h}){const o=k.useMemo(()=>j(t),[t]),i=v(s),c=!!s.assignedUserId&&o.some(e=>e.id===s.assignedUserId),r=!c&&!!i,x=c?s.assignedUserId:r?a:"";return n.jsxs("select",{id:g,"aria-label":m||"Assigned to",disabled:h,value:x,onClick:e=>e.stopPropagation(),onChange:e=>{const d=e.target.value;d!==a&&l(C(d))},className:p,children:[n.jsx("option",{value:"",children:"Unassigned"}),r&&n.jsx("option",{value:a,children:i}),o.map(e=>n.jsxs("option",{value:e.id,children:[e.name||e.email,e.title?` (${e.title})`:""]},e.id))]})}export{_ as A,M as C};
