import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{n,r,t as i}from"./RelayDriverFigure-Css8ZYDH.js";var a=e();function o(e){let o={a:`a`,h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Figure:s,Quiz:l,Warn:u}=o;return s||c(`Figure`,!0),l||c(`Quiz`,!0),u||c(`Warn`,!0),(0,a.jsxs)(a.Fragment,{children:[(0,a.jsx)(o.p,{children:`开关负责接通和断开，继电器让一个小电路去开关一个大电路，保护元件在出事时先牺牲自己。它们不参与计算，却决定电路用起来安不安全。`}),`
`,(0,a.jsx)(o.h2,{children:`开关：刀和掷`}),`
`,(0,a.jsxs)(o.p,{children:[(0,a.jsx)(o.strong,{children:`刀`}),`是一只开关同时控制几条独立的电路，`,(0,a.jsx)(o.strong,{children:`掷`}),`是每条电路能接到几个位置。`]}),`
`,(0,a.jsxs)(o.table,{children:[(0,a.jsx)(o.thead,{children:(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.th,{children:`名称`}),(0,a.jsx)(o.th,{children:`含义`}),(0,a.jsx)(o.th,{children:`常见用途`})]})}),(0,a.jsxs)(o.tbody,{children:[(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`SPST 单刀单掷`}),(0,a.jsx)(o.td,{children:`一条电路，通或断`}),(0,a.jsx)(o.td,{children:`电源开关`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`SPDT 单刀双掷`}),(0,a.jsx)(o.td,{children:`一条电路，两个位置二选一`}),(0,a.jsx)(o.td,{children:`模式选择，「电容器」一课里的充放电开关`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`DPDT 双刀双掷`}),(0,a.jsx)(o.td,{children:`两条电路同时切换`}),(0,a.jsxs)(o.td,{children:[`电机换向（不用机械触点的做法见 `,(0,a.jsx)(o.a,{href:`/learn/motors/h-bridge`,children:`H 桥`}),`）`]})]})]})]}),`
`,(0,a.jsxs)(o.p,{children:[(0,a.jsx)(o.strong,{children:`刀开关`}),`（图纸代号 QS）的名字来自形状：扳动手柄，金属刀片就插入或离开固定触点。它主要用来切断总电源、隔离检修，要先停掉负载再拉闸，带着大电流拉开会拉出电弧。「双刀」数的是一起切换的独立电路，拨动开关也可以是双刀。`]}),`
`,(0,a.jsxs)(o.p,{children:[(0,a.jsx)(o.strong,{children:`轻触按键`}),`是按下才接通、松手就断开的单刀单掷，最常见的是 6 mm × 6 mm 的四脚款。外壳上那只按钮按下去的手感从哪来，Turnery 有一节`,(0,a.jsx)(o.a,{href:`https://turnery.linjiejim.com/learn/lesson/button-feel`,children:`按键手感`}),`。描述触点有两个词：`]}),`
`,(0,a.jsxs)(o.ul,{children:[`
`,(0,a.jsxs)(o.li,{children:[(0,a.jsx)(o.strong,{children:`常开`}),`（NO）：平时断开，动作时接通。`]}),`
`,(0,a.jsxs)(o.li,{children:[(0,a.jsx)(o.strong,{children:`常闭`}),`（NC）：平时接通，动作时断开。`]}),`
`]}),`
`,(0,a.jsxs)(o.p,{children:[`机械触点闭合的瞬间会弹跳几毫秒，单片机可能把一次按键读成好几次，这叫`,(0,a.jsx)(o.strong,{children:`抖动`}),`。怎么消抖，留到「单片机与 GPIO」一课。`]}),`
`,(0,a.jsx)(o.h2,{children:`继电器：用电控制的开关`}),`
`,(0,a.jsxs)(o.p,{children:[(0,a.jsx)(o.strong,{children:`继电器`}),`里有一个线圈和一组触点。线圈通电产生磁力，吸动一片叫`,(0,a.jsx)(o.strong,{children:`衔铁`}),`的铁片，带着触点切换。线圈和触点之间只靠磁力和机械动作联系，没有导线相连，这叫`,(0,a.jsx)(o.strong,{children:`电气隔离`}),`。`]}),`
`,(0,a.jsx)(r,{}),`
`,(0,a.jsx)(o.p,{children:`所以 5 V、几十毫安的控制电路，能开关 220 V、几安的负载。继电器内部隔离了，整块板子却不一定能安全地接市电：还要看高压走线和低压部分之间留的距离、接线端子和外壳。动手练习先用低压负载。常见的 5 V 小型继电器（如 SRD-05VDC-SL-C）：`}),`
`,(0,a.jsxs)(o.table,{children:[(0,a.jsx)(o.thead,{children:(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.th,{children:`参数`}),(0,a.jsx)(o.th,{children:`典型值`})]})}),(0,a.jsxs)(o.tbody,{children:[(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`线圈`}),(0,a.jsx)(o.td,{children:`5 V，约 70 mA`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`触点`}),(0,a.jsx)(o.td,{children:`10 A / 250 V 交流`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`动作时间`}),(0,a.jsx)(o.td,{children:`约 10 ms`})]})]})]}),`
`,(0,a.jsx)(o.p,{children:`单片机的引脚一般只能给一二十毫安，带不动 70 mA 的线圈，中间要加一只三极管当电子开关。线圈是电感，按上一课的结论，两端必须反向并联续流二极管：`}),`
`,(0,a.jsx)(s,{caption:`继电器的标准驱动电路。GPIO 输出高电平，三极管导通，线圈得电；三极管怎么工作，留到「三极管（BJT）」一课。`,children:(0,a.jsx)(i,{})}),`
`,(0,a.jsxs)(o.p,{children:[`想象一下，前面实验里的继电器还能带动第二组触点。一组点亮指示灯，另一组把同一个信号传给`,(0,a.jsx)(o.a,{href:`/learn/components/contactor`,children:`下一课的接触器`}),`。在控制回路之间这样传递信号、扩展触点，就是`,(0,a.jsx)(o.strong,{children:`中间继电器`}),`（图纸代号 KA）的常见用途。它和接触器长什么样、怎么在图上认，也在下一课里对着看。`]}),`
`,(0,a.jsxs)(o.p,{children:[(0,a.jsx)(o.strong,{children:`固态继电器`}),`（SSR）用光耦和半导体开关代替线圈和触点：没有机械动作，无声、寿命长，但导通时有压降、会发热。`]}),`
`,(0,a.jsx)(l,{question:`继电器的线圈一侧和触点一侧，靠什么联系在一起？`,options:[`一根公共的地线`,`一只限流电阻`,`磁力带动的机械动作`],answer:2,explain:`线圈产生磁力吸动衔铁，衔铁带动触点。两侧没有导线相连，所以低压控制电路和高压负载是隔离的。`,hints:[`两侧要是有导线相连，就谈不上电气隔离了。线圈通电后产生的是什么？`,`电阻也导电，接上就把两侧连通了。想想衔铁为什么会动。`,``]}),`
`,(0,a.jsx)(o.h2,{children:`保护元件各防什么`}),`
`,(0,a.jsxs)(o.table,{children:[(0,a.jsx)(o.thead,{children:(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.th,{children:`元件`}),(0,a.jsx)(o.th,{children:`防什么`}),(0,a.jsx)(o.th,{children:`怎么起作用`}),(0,a.jsx)(o.th,{children:`怎么接`})]})}),(0,a.jsxs)(o.tbody,{children:[(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`保险丝`}),(0,a.jsx)(o.td,{children:`过流、短路`}),(0,a.jsx)(o.td,{children:`电流过大时熔断，一次性`}),(0,a.jsx)(o.td,{children:`串在电源入口`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`自恢复保险丝（PPTC）`}),(0,a.jsx)(o.td,{children:`过流`}),(0,a.jsx)(o.td,{children:`过流发热后电阻剧增，把电流压到很小；冷却后恢复`}),(0,a.jsx)(o.td,{children:`串联，USB 口常用`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`TVS 管、ESD 管`}),(0,a.jsx)(o.td,{children:`静电、瞬间过压`}),(0,a.jsx)(o.td,{children:`电压超过阈值就导通，把尖峰钳住，如 SMAJ5.0A`}),(0,a.jsx)(o.td,{children:`并在被保护的线和地之间`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`压敏电阻（MOV）`}),(0,a.jsx)(o.td,{children:`市电上的浪涌、雷击`}),(0,a.jsx)(o.td,{children:`同样是过压导通，能吸收的能量大，但会老化`}),(0,a.jsx)(o.td,{children:`并在火线和零线之间`})]})]})]}),`
`,(0,a.jsxs)(o.p,{children:[`规律只有一条：`,(0,a.jsx)(o.strong,{children:`防过流的串联，防过压的并联`}),`。`]}),`
`,(0,a.jsx)(n,{}),`
`,(0,a.jsx)(o.p,{children:`保险丝不是一过额定值就断：`}),`
`,(0,a.jsxs)(o.table,{children:[(0,a.jsx)(o.thead,{children:(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.th,{children:`电流`}),(0,a.jsx)(o.th,{children:`结果`})]})}),(0,a.jsxs)(o.tbody,{children:[(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`不超过额定值`}),(0,a.jsx)(o.td,{children:`长期不断`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`略高于额定值`}),(0,a.jsx)(o.td,{children:`发烫，可能很久才断，甚至不断`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`额定值的 2 倍`}),(0,a.jsx)(o.td,{children:`一两秒到一两分钟，看是快断还是慢断`})]}),(0,a.jsxs)(o.tr,{children:[(0,a.jsx)(o.td,{children:`短路`}),(0,a.jsx)(o.td,{children:`毫秒级`})]})]})]}),`
`,(0,a.jsx)(o.p,{children:`实验用的是简化的发热模型，真实的时间要查手册里的时间–电流曲线。选型时让正常工作电流不超过额定值的 75% 左右，同时额定值要低于导线和电源能承受的电流；电机这类启动电流大的负载选慢断型。`}),`
`,(0,a.jsx)(u,{title:`保险丝保护的是导线和电源，不是人`,children:(0,a.jsxs)(o.ul,{children:[`
`,(0,a.jsx)(o.li,{children:`几十毫安的电流流过人体就可能致命，保险丝却要到几安才动作。防触电靠的是漏电保护器和绝缘。`}),`
`,(0,a.jsx)(o.li,{children:`保险丝烧了，先找原因。不能换更大的，更不能用铜丝代替：那等于把起火的机会留给了导线。`}),`
`]})}),`
`,(0,a.jsx)(l,{question:`USB 接口的数据线想防静电，该用哪种元件、怎么接？`,options:[`保险丝，串在线上`,`ESD 管，并在线和地之间`,`压敏电阻，串在线上`],answer:1,explain:`静电是瞬间过压。防过压的元件并联：平时不导通，电压一超过阈值就把尖峰导到地。`,hints:[`保险丝防的是过流。静电是电流太大，还是瞬间电压太高？`,``,`压敏电阻是给市电防浪涌的。再核对一下：防过压的元件该怎么接？`]}),`
`,(0,a.jsx)(l,{question:`一台设备的 2 A 保险丝反复烧断。正确的做法是？`,options:[`找出过流的原因，排除后换同规格的`,`换成 10 A 的，就不会再烧`,`用一段铜丝接上`],answer:0,explain:`保险丝烧断说明电流确实超了。换大的或短接，下一次出事的就是导线和电源。`,hints:[``,`换大保险丝不会让过流的原因消失，只是不再拦住它。`,`铜丝等于没装保险丝，下次过流时最先发烫起火的是导线。`]}),`
`,(0,a.jsx)(o.h2,{children:`小结`}),`
`,(0,a.jsxs)(o.ul,{children:[`
`,(0,a.jsxs)(o.li,{children:[`开关用`,(0,a.jsx)(o.strong,{children:`刀`}),`和`,(0,a.jsx)(o.strong,{children:`掷`}),`描述：SPST、SPDT、DPDT；触点分`,(0,a.jsx)(o.strong,{children:`常开`}),`和`,(0,a.jsx)(o.strong,{children:`常闭`}),`。`]}),`
`,(0,a.jsxs)(o.li,{children:[(0,a.jsx)(o.strong,{children:`继电器`}),`靠磁力带动触点，线圈侧和触点侧电气隔离，可以用小电流控制大负载。`]}),`
`,(0,a.jsx)(o.li,{children:`驱动继电器要用三极管，线圈两端并联续流二极管。`}),`
`,(0,a.jsx)(o.li,{children:`保护元件：防过流的（保险丝、PPTC）串联，防过压的（TVS、压敏电阻）并联。`}),`
`,(0,a.jsx)(o.li,{children:`保险丝保护的是导线和电源，不保护人；烧了先找原因，换同规格的。`}),`
`]})]})}function s(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,a.jsx)(n,{...e,children:(0,a.jsx)(o,{...e})}):o(e)}function c(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{s as default};