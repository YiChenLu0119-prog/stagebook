/* Illustrated in-app FAQ & troubleshooting handbook (100% offline vector diagrams). */

function faqDiagramSVG(id){
 const t=s=>esc(tr(s));
 const frame=(inner,sub='')=>`<svg class="faq-diagram" viewBox="0 0 360 156" role="img" aria-label="${sub}" xmlns="http://www.w3.org/2000/svg"><defs><marker id="faqArr-${id}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#d99b2e"/></marker></defs><rect x="1" y="1" width="358" height="154" rx="10" fill="var(--faq-canvas,#1c1b18)" stroke="var(--faq-border,#3a352c)" stroke-width="1.2"/>${inner}</svg>`;
 switch(id){
  case 'set-props':
   return frame(`
    <rect x="16" y="18" width="202" height="120" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <g transform="translate(94 74) rotate(-10)">
     <rect x="-40" y="-20" width="80" height="40" rx="4" fill="#8b6343" stroke="#d99b2e" stroke-width="2"/>
     <rect x="-34" y="-14" width="68" height="28" rx="2" fill="none" stroke="#fff8e8" stroke-opacity=".3" stroke-width="1"/>
     <text x="0" y="4" text-anchor="middle" fill="#fffaf0" font-size="10.5" font-weight="700">${t('长桌 18×9')}</text>
     <line x1="0" y1="-20" x2="0" y2="-36" stroke="#d99b2e" stroke-width="1.6" stroke-dasharray="3 2"/>
     <circle cx="0" cy="-38" r="6.2" fill="#fff5d9" stroke="#9e6d1c" stroke-width="1.6"/>
     <text x="0" y="-35" text-anchor="middle" fill="#8c5a12" font-size="8.2" font-weight="700">↻</text>
     <rect x="34" y="14" width="12" height="12" rx="2" fill="#fff5d9" stroke="#9e6d1c" stroke-width="1.6"/>
    </g>
    <g transform="translate(176 96)">
     <rect x="-17" y="-15" width="34" height="30" rx="4" fill="#7b5b3e" stroke="#968a73" stroke-width="1.4" stroke-dasharray="3 2"/>
     <rect x="-14" y="-13" width="28" height="6.5" rx="2" fill="#1e1710" fill-opacity=".42"/>
     <text x="0" y="6" text-anchor="middle" fill="#fff" font-size="9.2" font-weight="600">${t('椅子')}</text>
     <circle cx="13" cy="-11" r="6.8" fill="#231c14"/>
     <text x="13" y="-8" text-anchor="middle" font-size="8.2">🔒</text>
    </g>
    <circle cx="174" cy="46" r="10.5" fill="#376f7b" stroke="#fff8e6" stroke-width="1.5"/>
    <text x="174" y="50" text-anchor="middle" fill="#fff" font-size="9.2" font-weight="700">H</text>
    <rect x="228" y="22" width="118" height="28" rx="6" fill="#2a261f" stroke="#d99b2e" stroke-width="1"/>
    <text x="287" y="40" text-anchor="middle" fill="#f3d286" font-size="9.3" font-weight="600">↻ ${t('顶钮旋转 15°')}</text>
    <rect x="228" y="62" width="118" height="28" rx="6" fill="#2a261f" stroke="#d99b2e" stroke-width="1"/>
    <text x="287" y="80" text-anchor="middle" fill="#f3d286" font-size="9.3" font-weight="600">⤢ ${t('右下角缩放')}</text>
    <rect x="228" y="102" width="118" height="28" rx="6" fill="#2a261f" stroke="#6f6553" stroke-width="1"/>
    <text x="287" y="120" text-anchor="middle" fill="#e5dcc8" font-size="9.3" font-weight="600">🔒 ${t('锁定防误拖')}</text>
   `,t('大道具缩放、旋转与锁定示意图'));
  case 'hand-props':
   return frame(`
    <rect x="18" y="18" width="324" height="120" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <circle cx="72" cy="78" r="15" fill="#376f7b" stroke="#fff8e6" stroke-width="2"/>
    <text x="72" y="82" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">A</text>
    <rect x="82" y="47" width="44" height="18" rx="9" fill="#c79a43" stroke="#fff9e8" stroke-width="1.4"/>
    <text x="104" y="59" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700">✉ ${t('信件')}</text>
    <path d="M 126 52 Q 178 22 224 62" fill="none" stroke="#d99b2e" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#faqArr-${id})"/>
    <rect x="148" y="25" width="60" height="18" rx="9" fill="#2c2214" stroke="#f0b429" stroke-width="1"/>
    <text x="178" y="37" text-anchor="middle" fill="#ffe6a8" font-size="9" font-weight="600">⇄ ${t('拖给 TA')}</text>
    <circle cx="242" cy="78" r="21" fill="#f0b42928" stroke="#d99b2e" stroke-width="1.8" stroke-dasharray="4 3"/>
    <circle cx="242" cy="78" r="15" fill="#9a5042" stroke="#fff8e6" stroke-width="2"/>
    <text x="242" y="82" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">B</text>
    <path d="M 104 68 Q 134 106 164 108" fill="none" stroke="#8b6343" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#faqArr-${id})"/>
    <rect x="170" y="96" width="62" height="28" rx="4" fill="#8b6343" stroke="#e09f24" stroke-width="1.5"/>
    <text x="201" y="114" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="600">${t('放到书桌上')}</text>
    <rect x="274" y="95" width="56" height="22" rx="11" fill="#5b8ca3" stroke="#fff9e8" stroke-width="1.2"/>
    <text x="302" y="109" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700">🥂 ${t('酒杯')}</text>
   `,t('随身道具跟随、递交与放桌示意图'));
  case 'polyline-curve':
   return frame(`
    <rect x="18" y="20" width="154" height="116" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <text x="95" y="37" text-anchor="middle" fill="#4f4331" font-size="10.5" font-weight="700">${t('锐角折线（单步拐弯）')}</text>
    <polyline points="42,114 96,56 146,110" fill="none" stroke="#376f7b" stroke-width="2.4" stroke-dasharray="5 3"/>
    <circle cx="42" cy="114" r="6" fill="none" stroke="#376f7b" stroke-width="1.6" stroke-dasharray="2 2"/>
    <polygon points="96,47 105,56 96,65 87,56" fill="#e6b95c" stroke="#3b2811" stroke-width="1.5"/>
    <circle cx="146" cy="110" r="9" fill="#376f7b" stroke="#fff" stroke-width="1.5"/>
    <text x="96" y="84" text-anchor="middle" fill="#6b5122" font-size="9">${t('拖菱形点 · 双击删')}</text>
    <rect x="188" y="20" width="154" height="116" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <text x="265" y="37" text-anchor="middle" fill="#4f4331" font-size="10.5" font-weight="700">${t('弧线绕弯（拖中点拉弧）')}</text>
    <path d="M 212 114 C 228 46, 300 46, 318 110" fill="none" stroke="#9a5042" stroke-width="2.4" stroke-dasharray="5 3"/>
    <circle cx="212" cy="114" r="6" fill="none" stroke="#9a5042" stroke-width="1.6" stroke-dasharray="2 2"/>
    <circle cx="265" cy="64" r="7" fill="#fff4d3" stroke="#8e6c30" stroke-width="1.6"/>
    <circle cx="265" cy="64" r="2.2" fill="#8e6c30"/>
    <circle cx="318" cy="110" r="9" fill="#9a5042" stroke="#fff" stroke-width="1.5"/>
    <text x="265" y="92" text-anchor="middle" fill="#6b5122" font-size="9">${t('拖圆点改弧度')}</text>
   `,t('折线与弧线走位对比图'));
  case 'partner-actions':
   return frame(`
    <rect x="18" y="18" width="324" height="120" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <line x1="66" y1="74" x2="128" y2="74" stroke="#d99b2e" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="97" cy="74" r="5" fill="#fff4d3" stroke="#9e6d1c" stroke-width="1.4"/>
    <circle cx="66" cy="74" r="14" fill="#376f7b" stroke="#fff" stroke-width="1.8"/>
    <circle cx="128" cy="74" r="14" fill="#9a5042" stroke="#fff" stroke-width="1.8"/>
    <text x="66" y="78" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">A</text>
    <text x="128" y="78" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">B</text>
    <text x="97" y="109" text-anchor="middle" fill="#4f4331" font-size="10" font-weight="700">🤝 ${t('牵手同步走位')}</text>
    <text x="97" y="123" text-anchor="middle" fill="#7a684b" font-size="8.8">${t('按住 Alt 可单独微调一人')}</text>
    <line x1="184" y1="32" x2="184" y2="124" stroke="#cbb998" stroke-width="1" stroke-dasharray="3 3"/>
    <circle cx="264" cy="74" r="32" fill="none" stroke="#d99b2e" stroke-width="1.6" stroke-dasharray="5 3"/>
    <circle cx="264" cy="74" r="3" fill="#9e6d1c"/>
    <circle cx="234" cy="74" r="12" fill="#376f7b" stroke="#fff" stroke-width="1.6"/>
    <circle cx="294" cy="74" r="12" fill="#9a5042" stroke="#fff" stroke-width="1.6"/>
    <path d="M 264 42 A 32 32 0 0 1 290 55" fill="none" stroke="#d99b2e" stroke-width="2" marker-end="url(#faqArr-${id})"/>
    <text x="264" y="123" text-anchor="middle" fill="#4f4331" font-size="10" font-weight="700">↻ ${t('牵手转圈 / 拥抱')}</text>
   `,t('双人牵手与转圈示意图'));
  case 'tap-to-edit':
   return frame(`
    <rect x="20" y="18" width="320" height="44" rx="8" fill="#2a241b" stroke="#d99b2e" stroke-width="1.3"/>
    <text x="34" y="44" fill="#f3d286" font-size="11" font-weight="700">🎹 ${t('听歌快编')}</text>
    ${[['D',t('跳舞'),114],['B',t('卡点'),164],['T',t('转身'),214],['H',t('牵手'),264],['M',t('步骤'),310]].map(([k,lbl,x])=>`<rect x="${x-14}" y="27" width="20" height="18" rx="4" fill="#3e3528" stroke="#c89d47" stroke-width="1"/><text x="${x-4}" y="39" text-anchor="middle" fill="#fff5d9" font-size="9.5" font-weight="700">${k}</text><text x="${x-4}" y="56" text-anchor="middle" fill="#cbbda0" font-size="8.5">${lbl}</text>`).join('')}
    <rect x="20" y="76" width="320" height="60" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.2"/>
    <circle cx="96" cy="106" r="24" fill="none" stroke="#7d5ca8" stroke-width="1.4" stroke-dasharray="4 3"/>
    <circle cx="96" cy="106" r="14" fill="none" stroke="#7d5ca8" stroke-width="1.4" stroke-dasharray="3 2"/>
    <circle cx="96" cy="106" r="9" fill="#376f7b"/>
    <text x="96" y="132" text-anchor="middle" fill="#5e477d" font-size="9" font-weight="700">${t('D 原地跳舞小涟漪')}</text>
    <circle cx="244" cy="106" r="26" fill="#f0b42925" stroke="#d89216" stroke-width="2.2"/>
    <circle cx="244" cy="106" r="16" fill="none" stroke="#d89216" stroke-width="1.4"/>
    <circle cx="244" cy="106" r="9" fill="#9a5042"/>
    <text x="244" y="132" text-anchor="middle" fill="#9a640b" font-size="9" font-weight="700">💥 ${t('B 大涟漪卡点')}</text>
   `,t('听歌快编快捷键与涟漪效果示意图'));
  case 'timeline-zoom-rows':
   return frame(`
    <rect x="18" y="16" width="324" height="92" rx="8" fill="#23201b" stroke="#453e32" stroke-width="1.2"/>
    <rect x="18" y="16" width="76" height="92" rx="8" fill="#2c2822"/>
    <circle cx="34" cy="54" r="7" fill="#376f7b"/>
    <text x="47" y="58" fill="#f0e7d6" font-size="10" font-weight="600">Hamilton</text>
    <rect x="104" y="24" width="96" height="22" rx="5" fill="#376f7b"/>
    <text x="152" y="39" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="600">${t('走位 · 上前两步')}</text>
    <rect x="104" y="52" width="160" height="22" rx="5" fill="#6f4e99" stroke="#bfa1eb" stroke-width="1"/>
    <text x="138" y="67" fill="#fff" font-size="9">${t('💃 原地跳舞')}</text>
    <polygon points="196,57 202,63 196,69 190,63" fill="#f5c344" stroke="#3c2604" stroke-width="1.2"/>
    <polygon points="234,57 240,63 234,69 228,63" fill="#f5c344" stroke="#3c2604" stroke-width="1.2"/>
    <rect x="212" y="24" width="114" height="22" rx="5" fill="#c79a43"/>
    <text x="269" y="39" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="600">✉ ${t('持有「信件」')}</text>
    <rect x="104" y="80" width="108" height="20" rx="5" fill="#9a6e2d"/>
    <text x="158" y="93" text-anchor="middle" fill="#fff8e6" font-size="8.8">🤝 ${t('与 Burr 牵手')}</text>
    <rect x="18" y="116" width="324" height="26" rx="6" fill="#2a261f" stroke="#5b503e" stroke-width="1"/>
    <text x="180" y="133" text-anchor="middle" fill="#f3d286" font-size="10.2" font-weight="600">🤏 ${t('Mac 触控板双指捏合 / ⌘+滚轮 围绕指针丝滑缩放')}</text>
   `,t('演员绑定时间线与双指缩放示意图'));
  case 'rhythm-walkthrough':
   return frame(`
    <rect x="18" y="18" width="144" height="120" rx="8" fill="#f3ebd8" stroke="#9d875e" stroke-width="1.4"/>
    <circle cx="90" cy="74" r="34" fill="none" stroke="#e09f24" stroke-width="2.4" stroke-dasharray="6 3"/>
    <circle cx="90" cy="74" r="22" fill="none" stroke="#e09f24" stroke-width="1.4" opacity=".5"/>
    <circle cx="90" cy="74" r="13" fill="#376f7b" stroke="#fff" stroke-width="2"/>
    <text x="90" y="78" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">H</text>
    <text x="90" y="124" text-anchor="middle" fill="#7a510c" font-size="9.5" font-weight="700">${t('金色缩圈撞边即卡点')}</text>
    <rect x="174" y="18" width="168" height="54" rx="8" fill="#27231c" stroke="#c89d47" stroke-width="1.2"/>
    <text x="188" y="37" fill="#cbbda0" font-size="9">${t('下一次移动')}</text>
    <text x="188" y="60" fill="#f5c344" font-size="18" font-weight="700">2.4 ${t('秒')}</text>
    <text x="248" y="58" fill="#ede4d3" font-size="9.5">♪ “My Shot”</text>
    <rect x="174" y="82" width="168" height="56" rx="8" fill="#27231c" stroke="#5b4e38" stroke-width="1.2"/>
    <text x="186" y="99" fill="#f3d286" font-size="9.5" font-weight="700">${t('提前 3 秒音游判定轨')}</text>
    <line x1="186" y1="119" x2="330" y2="119" stroke="#665a44" stroke-width="2"/>
    <line x1="206" y1="107" x2="206" y2="131" stroke="#f5c344" stroke-width="2.6"/>
    <polygon points="244,112 251,119 244,126 237,119" fill="#f5c344"/>
    <polygon points="292,112 299,119 292,126 285,119" fill="#e2a83b"/>
   `,t('走位排练音游缩圈与判定轨示意图'));
  case 'lan-sync':
   return frame(`
    <rect x="20" y="24" width="128" height="94" rx="8" fill="#28241d" stroke="#c89d47" stroke-width="1.4"/>
    <text x="84" y="42" text-anchor="middle" fill="#f3d286" font-size="10" font-weight="700">💻 ${t('导演电脑 · 排练房')}</text>
    <rect x="58" y="50" width="52" height="52" rx="4" fill="#fff"/>
    <rect x="64" y="56" width="14" height="14" fill="#1b1814"/><rect x="90" y="56" width="14" height="14" fill="#1b1814"/>
    <rect x="64" y="82" width="14" height="14" fill="#1b1814"/><rect x="84" y="76" width="8" height="8" fill="#1b1814"/><rect x="94" y="86" width="10" height="10" fill="#1b1814"/>
    <text x="84" y="133" text-anchor="middle" fill="#cbbda0" font-size="9.2">${t('扫码 + 4位口令')}</text>
    <path d="M 156 71 L 204 71" stroke="#d99b2e" stroke-width="2.2" stroke-dasharray="4 3" marker-end="url(#faqArr-${id})"/>
    <text x="180" y="61" text-anchor="middle" fill="#f3d286" font-size="9">Wi-Fi</text>
    <rect x="214" y="22" width="58" height="108" rx="10" fill="#26221c" stroke="#857861" stroke-width="1.4"/>
    <rect x="220" y="34" width="46" height="44" rx="4" fill="#f3ebd8"/>
    <circle cx="243" cy="56" r="7" fill="#376f7b"/>
    <rect x="220" y="86" width="46" height="8" rx="3" fill="#c89d47"/>
    <rect x="220" y="98" width="34" height="6" rx="2" fill="#6f6553"/>
    <text x="243" y="143" text-anchor="middle" fill="#cbbda0" font-size="9">${t('演员手机')}</text>
    <rect x="284" y="22" width="58" height="108" rx="10" fill="#26221c" stroke="#857861" stroke-width="1.4"/>
    <rect x="290" y="34" width="46" height="20" rx="4" fill="#383024"/>
    <text x="313" y="48" text-anchor="middle" fill="#f5c344" font-size="9" font-weight="700">♪ ${t('大字歌词')}</text>
    <rect x="290" y="62" width="46" height="8" rx="3" fill="#8f836e"/>
    <rect x="290" y="76" width="38" height="8" rx="3" fill="#6f6553"/>
    <text x="313" y="143" text-anchor="middle" fill="#cbbda0" font-size="9">${t('平板同步')}</text>
   `,t('排练室局域网扫码同屏示意图'));
  case 'storage-share':
   return frame(`
    <rect x="20" y="24" width="132" height="108" rx="8" fill="#28241d" stroke="#7d9d68" stroke-width="1.4"/>
    <text x="86" y="44" text-anchor="middle" fill="#b7df9b" font-size="10.5" font-weight="700">🗄 ${t('本地演出库 v2')}</text>
    <text x="86" y="66" text-anchor="middle" fill="#e5dcc8" font-size="9">• ${t('多场演出独立目录')}</text>
    <text x="86" y="84" text-anchor="middle" fill="#e5dcc8" font-size="9">• ${t('音视频零内存流式直读')}</text>
    <text x="86" y="102" text-anchor="middle" fill="#e5dcc8" font-size="9">• ${t('素材去重 + 自动备份')}</text>
    <text x="86" y="120" text-anchor="middle" fill="#9fb092" font-size="8.5">${t('多小时大戏也不卡顿')}</text>
    <path d="M 156 58 L 198 46" stroke="#d99b2e" stroke-width="1.8" marker-end="url(#faqArr-${id})"/>
    <path d="M 156 98 L 198 110" stroke="#d99b2e" stroke-width="1.8" marker-end="url(#faqArr-${id})"/>
    <rect x="206" y="22" width="134" height="48" rx="8" fill="#2d261b" stroke="#c89d47" stroke-width="1.3"/>
    <text x="273" y="43" text-anchor="middle" fill="#f5c344" font-size="10.5" font-weight="700">💾 ${t('「保存」自己留档')}</text>
    <text x="273" y="60" text-anchor="middle" fill="#cbbda0" font-size="8.8">${t('增量快存 · 保留全部版本')}</text>
    <rect x="206" y="86" width="134" height="48" rx="8" fill="#242b2d" stroke="#5b8ca3" stroke-width="1.3"/>
    <text x="273" y="107" text-anchor="middle" fill="#9bd0e8" font-size="10.5" font-weight="700">📦 ${t('「发给演员」ZIP')}</text>
    <text x="273" y="124" text-anchor="middle" fill="#b7cdd6" font-size="8.8">${t('只打包本场 · 导入即播')}</text>
   `,t('本地演出库储存与分享示意图'));
  default:
   return frame(`
    <rect x="20" y="20" width="320" height="52" rx="8" fill="#27231c" stroke="#594f3e" stroke-width="1.2"/>
    <rect x="32" y="34" width="26" height="24" rx="5" fill="#c89d47"/><text x="45" y="50" text-anchor="middle" fill="#1e170d" font-size="11" font-weight="700">▶</text>
    <rect x="68" y="34" width="24" height="24" rx="5" fill="#5e4920" stroke="#f5c344" stroke-width="1.4"/><text x="80" y="50" text-anchor="middle" fill="#ffe6a8" font-size="11" font-weight="700">A</text>
    <rect x="98" y="34" width="24" height="24" rx="5" fill="#5e4920" stroke="#f5c344" stroke-width="1.4"/><text x="110" y="50" text-anchor="middle" fill="#ffe6a8" font-size="11" font-weight="700">B</text>
    <rect x="134" y="34" width="92" height="24" rx="5" fill="#342f26" stroke="#80735c"/><text x="180" y="50" text-anchor="middle" fill="#f0e7d6" font-size="9.8">♫ ${t('连接音乐')}</text>
    <rect x="234" y="34" width="92" height="24" rx="5" fill="#342f26" stroke="#80735c"/><text x="280" y="50" text-anchor="middle" fill="#cbbda0" font-size="9.8">🔇 ${t('静音走台')}</text>
    <rect x="20" y="86" width="320" height="50" rx="8" fill="#232c24" stroke="#78a672" stroke-width="1.3"/>
    <text x="36" y="108" fill="#b7df9b" font-size="10.5" font-weight="700">⬆ ${t('发现新版本 · 一键下载更新')}</text>
    <text x="36" y="125" fill="#c4d6c2" font-size="9">${t('可在 ⋯ → 检查更新 开启或关闭启动自动提醒')}</text>
    <rect x="256" y="98" width="72" height="26" rx="6" fill="#c89d47"/>
    <text x="292" y="115" text-anchor="middle" fill="#1e170d" font-size="10" font-weight="700">${t('直接下载')}</text>
   `,t('音频连接、AB循环与自动更新示意图'));
 }
}

const FAQ_CATEGORIES=[
 {id:'all',label:'全部问题'},
 {id:'props',label:'大道具与随身道具'},
 {id:'blocking',label:'走位、折线与双人'},
 {id:'timeline',label:'时间轴与听歌快编'},
 {id:'rehearsal',label:'演员排练与同屏'},
 {id:'files',label:'储存、分享与更新'}
];

const FAQ_ITEMS=[
 {
  id:'set-props',cat:'props',
  question:'大道具（桌椅、平台）怎么调大小和角度，排演员时怎么防止误拖？',
  keywords:'大道具 桌子 椅子 平台 缩放 大小 旋转 角度 锁定 误拖 景片 set prop resize rotate lock',
  summary:'大道具会铺在演员下方，选中后可直接在舞台上拉角缩放、拖顶钮旋转，并可一键锁定防误碰。',
  steps:[
   '切到左侧「道具」栏，点「＋ 大道具」，可直接选长桌、圆桌、椅子（带靠背方向）或平台预设。',
   '在舞台上单击大道具：拖右下角金色方点直接改宽深尺寸，拖上方圆点旋转角度（每 15° 自动吸附）。',
   '摆好位置后点右侧或列表旁的「🔒 锁定」；锁定后排演员走位时不会把桌子拖歪，需要迁景时再解锁即可。'
  ],
  tip:'把随身道具（如酒杯、信件）直接拖到桌子上后，之后推动或旋转桌子，桌上的物件也会自动跟着走。',
  cta:{label:'去左侧「道具」栏看看',run:async()=>{await action('mode-edit');await action('left-props');}}
 },
 {
  id:'hand-props',cat:'props',
  question:'随身道具（信件、酒杯、手枪）怎么交给演员、在两人间递交或放到桌子上？',
  keywords:'随身道具 信件 酒杯 手枪 拿着 递交 传道具 放下 桌子 跟随 演员 hand prop pass carry',
  summary:'随身道具自动跟随持有演员移动，用「直接拖动徽章」就能完成交给演员、两人递交或放到大道具上。',
  steps:[
   '点左侧「道具 → ＋ 随身道具」，或在某个演员的右侧面板展开「随身道具」直接点「＋ 新建随身道具」。',
   '在舞台上直接拖动演员肩旁的道具小徽章：拖到另一位演员身上松手，会自动生成一段弧线递交动画；拖到大道具上会放到桌面上。',
   '也可以选中道具后，在右侧「流转时间表」里精确修改每一次拿起、递交、放下或收起的秒数；演员自己的时间轴行里也会同步显示道具色条。'
  ],
  tip:'在舞台上按住 Shift 同时选中「1 位演员 + 1 件随身道具」，浮条上会出现「✋ 让 TA 拿起」快捷按钮。',
  cta:{label:'打开「道具」栏体验',run:async()=>{await action('mode-edit');await action('left-props');}}
 },
 {
  id:'polyline-curve',cat:'blocking',
  question:'怎么在同一步里让演员走「锐角折线拐弯」或「弧线绕弯」？',
  keywords:'折线 锐角 拐弯 弧线 绕弯 路线 拐点 路径 曲线 straight polyline curve',
  summary:'一个步骤内就能自由切换直走、锐角折线与弧线绕弯，且沿路线保持匀速移动。',
  steps:[
   '先选中某一步里已移动的演员，在右侧点「折线」即可立刻生成锐角拐点；或在舞台上双击路线线段直接加拐点。',
   '拖动舞台上的金色菱形点自由调拐角位置，双击任意菱形拐点可删除。',
   '想要柔和弧线时点「绕弯」，再直接拖动路线中段的圆形手柄就能拉出想要的弯度。'
  ],
  tip:'如果直线穿过了舞台边墙，右侧会自动出现「经过上下场口」建议，一键即可绕过墙体。',
  cta:{label:'切到「排戏」舞台',run:async()=>{await action('mode-edit');}}
 },
 {
  id:'partner-actions',cat:'blocking',
  question:'怎么排两位演员「牵手同步走位」、「拥抱」或「牵手转圈」？',
  keywords:'牵手 拥抱 转圈 双人 互动 同步走 一起走 hold hug spin partner',
  summary:'Shift 同时选中两位演员即可调出双人动作浮条，牵手期间拖一人自动带动另一人。',
  steps:[
   '在舞台上按住 Shift 点击两位演员（或空白处框选两人），舞台顶部会自动浮出快捷条。',
   '点「牵手」后，拖动其中一人走路，另一人会同步保持队形跟着走；临时想微调某一人时，按住 Alt 再拖即可。',
   '点「拥抱」或「转圈」可选择以 A、B 或两人中点为圆心，设置圈数与方向；结束牵手时在对应时间点一下「松手」即可。'
  ],
  tip:'角色「朝向与转身」默认关闭，不设置时舞台零箭头干扰；需要明确面向某方向时，再在演员右侧展开设置。',
  cta:{label:'切到「排戏」编排',run:async()=>{await action('mode-edit');}}
 },
 {
  id:'tap-to-edit',cat:'timeline',
  question:'听歌排舞时，怎么边放音乐边快速记下原地跳舞、大卡点和转身？',
  keywords:'听歌快编 卡点 涟漪 原地跳舞 快捷键 节奏 编舞 tap edit beat dance',
  summary:'开启「🎹 听歌快编」后无需反复暂停，跟着音乐按键实时落点，随后在时间轴精修。',
  steps:[
   '先在舞台上选中要编排的演员（不选则对全体演员生效），再点底部播放栏的「🎹 听歌快编」。',
   '按空格播放音乐：按 D 开始/结束原地跳舞（小涟漪），按 B 在舞段里敲下大涟漪卡点，按 T 转身，按 H/G/R 记双人动作，按 M 随时插入新走台步骤。',
   '停下后切到「时间轴」，直接在演员行里的紫色舞段条上左右拖动金色菱形点，精确对齐鼓点。'
  ],
  tip:'小涟漪和大涟漪合在同一个舞段里管理，不会拆散成一堆零碎条目，导出排练视频时也会完整渲染。',
  cta:{label:'开启「🎹 听歌快编」',run:async()=>{await action('mode-edit');await action('choreo-tap-toggle');}}
 },
 {
  id:'timeline-zoom-rows',cat:'timeline',
  question:'为什么卡点、牵手和随身道具都在演员自己的时间行里？触控板双指怎么缩放？',
  keywords:'时间轴 缩放 双指 捏合 触控板 轨道 演员行 拖动 zoom pinch trackpad timeline',
  summary:'所有跟人走的动作都直接绑在对应演员自己的行里；时间轴支持触控板双指捏合围绕鼠标缩放。',
  steps:[
   '切到底部「时间轴」后，每位演员的走位、原地跳舞（带金色卡点菱形）、双人牵手和随身道具都在 TA 自己的行内：不重叠时排在同一行，同时发生时自动叠放在下方。',
   '在 Mac 触控板上把鼠标停在时间轴区域，双指直接张开/捏合就能顺滑缩放；也可以按住 ⌘/Ctrl + 滚轮，或拖动工具栏滑块。',
   '排大场面角色太多时，点时间轴栏的「只看所选」即可只专注编辑当前选中的几位演员。'
  ],
  tip:'在时间轴空白处右键可以直接从该秒数播放或添加步骤；选中色条按 ← / → 微调 0.1 秒（加 Shift 为 1 秒）。',
  cta:{label:'展开「时间轴」',run:async()=>{await action('mode-edit');await action('bottom-timeline');}}
 },
 {
  id:'rhythm-walkthrough',cat:'rehearsal',
  question:'演员排练时怎么看自己的下一次移动、触发歌词和音游卡点预告？',
  keywords:'走位排练 演员 倒计时 音游 缩圈 判定轨 大字练歌 和声 walkthrough rhythm beat',
  summary:'切到「练戏 → 走位排练」选好自己的角色，系统会同步给出倒计时、触发歌词和音游级卡点预告。',
  steps:[
   '点顶栏「练戏」，在舞台上方「我的角色」里选好自己演的人物。',
   '右侧卡片会实时倒数下一次移动秒数并标出触发歌词，点 ← / → 按钮可在「我的移动」之间快速跳转。',
   '遇到带有音乐卡点的舞段，舞台上你的圆点会出现金色缩圈（撞边即卡点），同时亮出提前 3 秒滑动的音游判定轨；切到「大字练歌」会自动延续同一角色。'
  ],
  tip:'手机或平板打开时，音游卡点轨会自动贴在舞台正下方，一只手拿着排练也不遮挡视线。',
  cta:{label:'进入「走位排练」',run:async()=>{await action('mode-rehearse');}}
 },
 {
  id:'lan-sync',cat:'rehearsal',
  question:'排练室里怎么让演员用手机或 iPad 实时同步看导演的走位和歌词？',
  keywords:'手机 iPad 平板 同屏 扫码 二维码 局域网 排练房 LAN QR sync room',
  summary:'只要在同一 Wi-Fi 下，导演一键开启局域网排练房，演员扫码免装软件就能实时跟看。',
  steps:[
   '在导演的桌面客户端点右上角「⋯ → 团队排练房」，开启局域网房间，屏幕上会显示二维码和 4 位安全口令。',
   '排练室里的演员把手机或 iPad 连到同一个 Wi-Fi，扫码并输入口令即可进房，全程走本地局域网不耗流量、不上传云端。',
   '导演拖动时间轴或播放时，演员端自动跟随画面与歌词；需要单独看自己站位时也能随时自由切换视角。'
  ],
  tip:'如果现场没开 Wi-Fi，也可以用手机开热点把导演电脑和演员手机连到一起照常同屏。',
  cta:{label:'打开「团队排练房」',run:async()=>{await action('team-sync');}}
 },
 {
  id:'storage-share',cat:'files',
  question:'一部两三小时的多曲目大戏，音视频很大，存在哪里？留档和发给演员用哪个？',
  keywords:'储存 保存 导出 ZIP 发给演员 空间 备份 多小时 大戏 丢数据 storage backup share',
  summary:'桌面版内置本地演出库，音视频按需流式读取不占内存；自己用点「保存」，发团员用「发给演员」。',
  steps:[
   'Mac 原生版自动把每场演出按标准文件夹保存在本地演出库，相同音视频文件自动去重省空间，每次保存仅写变动曲目，两三小时的整剧也能秒开秒存。',
   '点左下角「离线使用 / 储存管理」可以查看每场演出占了多少空间、一键在访达打开文件夹、清理旧备份或开启可选 Git 团队同步。',
   '平时自己留档直接点右上角「保存」；要把排练包发给全团时，点「⋯ → 发给演员」导出干净的 ZIP，别人导入后音乐和走位立刻齐全。'
  ],
  tip:'软件完全离线优先，没有任何账号锁定；随时能导出标准 ZIP 或便携单页 HTML 带走。',
  cta:{label:'打开「储存管理」',run:async()=>{await action('storage-manager');}}
 },
 {
  id:'audio-loop-updates',cat:'files',
  question:'播放没声音、想反复循环练其中一小段，或怎么检查软件新版本？',
  keywords:'没声音 无声 音频 MP3 静音 循环 A B 片段 更新 下载 新版本 audio loop update',
  summary:'没连音乐时可一键补连或静音走台；点 A/B 即可精确循环片段；更新提示可在菜单随时检测。',
  steps:[
   '完整 ZIP 里的 MP3 会自动接上；若底部显示「连接音乐」，点一下选中对应 MP3 再保存即可。暂时没有伴奏时点「静音走台」也能照常排戏。',
   '想反复抠某一小段走位：播放指针移到起点点底部「A」，移到终点点「B」即刻循环；再点 B 暂停循环，再点 A 清除标记。',
   '点右上角「⋯ → 检查更新…」可随时查看是否有新版本并直接下载；也能在里面自由开关「每次启动自动检查更新」。'
  ],
  tip:'按住 ⌘/Ctrl + Shift + K（或点顶栏放大镜「查找功能」）输任意关键词，系统会直接高亮指向那个按钮在哪里。',
  cta:{label:'打开「检查更新…」',run:async()=>{await action('check-updates');}}
 }
];

let faqCategory='all',faqQuery='';

function faqFilteredItems(cat=faqCategory,query=faqQuery){
 const q=String(query||'').trim().toLowerCase();
 const matchText=item=>{
  if(!q)return true;
  const hay=[item.question,tr(item.question),item.summary,tr(item.summary),item.keywords,...item.steps.map(s=>s+' '+tr(s)),item.tip,tr(item.tip)].join(' ').toLowerCase();
  return q.split(/\s+/).every(tok=>hay.includes(tok));
 };
 const inCat=FAQ_ITEMS.filter(item=>(cat==='all'||item.cat===cat)&&matchText(item));
 if(inCat.length||!q||cat==='all')return inCat;
 return FAQ_ITEMS.filter(matchText);
}

function renderFaqCards(){
 const list=faqFilteredItems(faqCategory,faqQuery);
 const wrap=$('#faqList');if(!wrap)return;
 if(!list.length){
  wrap.innerHTML=`<div class="faq-empty"><p>${esc(tr('没有找到匹配的常见问题，试试换个更简短的关键词（如：道具、折线、卡点、同屏）。'))}</p><button type="button" id="faqResetFilter">${esc(tr('查看全部常见问题'))}</button></div>`;
  const btn=$('#faqResetFilter');
  if(btn)btn.onclick=()=>{faqCategory='all';faqQuery='';if($('#faqSearch'))$('#faqSearch').value='';renderFaqDialogBody();};
  return;
 }
 const catMap=Object.fromEntries(FAQ_CATEGORIES.map(c=>[c.id,tr(c.label)]));
 wrap.innerHTML=list.map((item,idx)=>{
  const openAttr=(list.length<=3||idx===0)?' open':'';
  const stepsHTML=item.steps.map((s,i)=>`<li><span class="faq-step-num">${i+1}</span><span>${esc(tr(s))}</span></li>`).join('');
  return `<details class="faq-card" data-faq-id="${esc(item.id)}"${openAttr}>
   <summary class="faq-card-head">
    <div class="faq-q-main">
     <span class="faq-cat-badge">${esc(catMap[item.cat]||'')}</span>
     <strong>${esc(tr(item.question))}</strong>
     <small>${esc(tr(item.summary))}</small>
    </div>
    <span class="faq-chevron" aria-hidden="true">▾</span>
   </summary>
   <div class="faq-card-body">
    <div class="faq-visual">${faqDiagramSVG(item.id)}</div>
    <div class="faq-text">
     <ol class="faq-steps">${stepsHTML}</ol>
     <div class="faq-tip"><b>💡 ${esc(tr('小技巧'))}：</b>${esc(tr(item.tip))}</div>
     ${item.cta?`<div class="faq-card-actions"><button type="button" class="outline" data-faq-try="${esc(item.id)}">${esc(tr(item.cta.label))} →</button></div>`:''}
    </div>
   </div>
  </details>`;
 }).join('');
 const countEl=$('#faqCount');
 if(countEl)countEl.textContent=ui`共 ${list.length} 条图文解答`;
}

function renderFaqDialogBody(){
 const catsHTML=FAQ_CATEGORIES.map(c=>{
  const n=c.id==='all'?FAQ_ITEMS.length:FAQ_ITEMS.filter(x=>x.cat===c.id).length;
  return `<button type="button" class="faq-cat-pill ${faqCategory===c.id?'selected':''}" data-faq-cat="${esc(c.id)}">${esc(tr(c.label))} <span>${n}</span></button>`;
 }).join('');
 const catsWrap=$('#faqCats');
 if(catsWrap)catsWrap.innerHTML=catsHTML;
 renderFaqCards();
}

function faqDialog(initialCategory='all'){
 pause();
 faqCategory=FAQ_CATEGORIES.some(c=>c.id===initialCategory)?initialCategory:'all';
 faqQuery='';
 const dialog=$('#dialog');
 modal(tr('常见问题与图文指南（FAQ）'),ui`<div id="faqShell" class="faq-shell">
  <div class="faq-toolbar">
   <div class="faq-search-wrap">
    <input id="faqSearch" type="search" autocomplete="off" placeholder="搜索常见问题，例如：大道具、随身道具、折线、卡点、触控板缩放、手机同屏…" aria-label="搜索常见问题">
    <span id="faqCount" class="faq-count"></span>
   </div>
   <div id="faqCats" class="faq-cats" role="tablist" aria-label="问题分类"></div>
  </div>
  <div id="faqList" class="faq-list"></div>
  <div class="faq-footer">
   <span class="muted">找不到对应入口？可以用「查找功能」直接高亮定位按钮，或走一遍 1 分钟新手教程。</span>
   <div class="row wrap">
    <button type="button" data-faq-shortcut="feature-find">🔍 查找功能</button>
    <button type="button" data-faq-shortcut="tutorial-start">✨ 新手教程</button>
    <button type="button" data-faq-shortcut="edit-shortcuts">⌨ 快捷键表</button>
   </div>
  </div>
 </div>`);
 dialog?.classList?.add('faq-dialog');
 renderFaqDialogBody();
 const search=$('#faqSearch');
 if(search){
  search.oninput=()=>{faqQuery=search.value;renderFaqCards();};
  search.focus();
 }
 const shell=$('#faqShell');
 if(shell){
  shell.onclick=async ev=>{
   const catBtn=ev.target.closest?.('[data-faq-cat]');
   if(catBtn){faqCategory=catBtn.dataset.faqCat;renderFaqDialogBody();return;}
   const tryBtn=ev.target.closest?.('[data-faq-try]');
   if(tryBtn){
    const item=FAQ_ITEMS.find(x=>x.id===tryBtn.dataset.faqTry);
    if(item?.cta?.run){closeModal();await item.cta.run();}
    return;
   }
   const shortBtn=ev.target.closest?.('[data-faq-shortcut]');
   if(shortBtn){closeModal();await action(shortBtn.dataset.faqShortcut);}
  };
 }
}
