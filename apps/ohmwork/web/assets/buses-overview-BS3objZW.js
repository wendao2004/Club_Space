import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{t as n}from"./DifferentialLab-DmSJ_wEk.js";var r=e();function i(e){let i={h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Quiz:a,Tip:s,Warn:c}=i;return a||o(`Quiz`,!0),s||o(`Tip`,!0),c||o(`Warn`,!0),(0,r.jsxs)(r.Fragment,{children:[(0,r.jsx)(i.p,{children:`UART、I²C、SPI 都是板子上的近距离接口：线一长、环境一吵就出错。设备和设备之间要拉几米到上千米的线，靠的是另一类总线。它们的共同基础是差分信号。`}),`
`,(0,r.jsx)(i.h2,{children:`差分信号`}),`
`,(0,r.jsxs)(i.p,{children:[`前面的接口都是`,(0,r.jsx)(i.strong,{children:`单端信号`}),`：用一根线对地的电压表示 0 和 1。干扰叠在这根线上，接收端分不清哪部分是信号。`]}),`
`,(0,r.jsxs)(i.p,{children:[(0,r.jsx)(i.strong,{children:`差分信号`}),`用两根线传一对相反的电压，接收端只看两者之差。两根线绞在一起（`,(0,r.jsx)(i.strong,{children:`双绞线`}),`），受到的干扰几乎一样。这部分两根线共有的电压叫`,(0,r.jsx)(i.strong,{children:`共模`}),`电压，一相减就消掉了。`]}),`
`,(0,r.jsx)(n,{}),`
`,(0,r.jsx)(i.p,{children:`差分还顺带解决了「地」的问题。两台设备相距很远时，各自的地电位可能差出几伏，单端信号会被直接带偏；差分接收器只要共模电压还在允许范围内，就不受影响。`}),`
`,(0,r.jsx)(i.h2,{children:`终端电阻`}),`
`,(0,r.jsxs)(i.p,{children:[`线很长时，信号跑到尽头会像回声一样反射回来，和后面的信号叠在一起。办法是在总线的`,(0,r.jsx)(i.strong,{children:`两端`}),`各并一只 120 Ω 的`,(0,r.jsx)(i.strong,{children:`终端电阻`}),`。它等于双绞线的特征阻抗，把信号「吃掉」，不再反射。为什么是这个数，「传输线与阻抗匹配」一课再讲。`]}),`
`,(0,r.jsx)(s,{title:`用万用表查终端电阻`,children:(0,r.jsx)(i.p,{children:`断电后量两根信号线之间的电阻。两端各 120 Ω，并联起来应该是 60 Ω 左右；量到 120 Ω，说明从测量点只看得到一只：要么另一端少装了，要么中间的线断了。`})}),`
`,(0,r.jsx)(a,{question:`一条 CAN 总线断电后，在 CAN_H 和 CAN_L 之间量到 120 Ω。说明什么？`,options:[`终端电阻正常`,`测量点只接着一只终端电阻：另一端少装，或者线在中间断了`,`总线短路了`],answer:1,explain:`两端各一只 120 Ω，并联后应是 60 Ω。量到 120 Ω，说明测量点只接着一只：可能另一端那只没装，也可能线在中间断了。下一步到另一端再量一次，再查线束通断。`,hints:[`两只 120 Ω 并联后该是多少？拿它和量到的 120 Ω 比一比。`,``,`短路时两线之间接近 0 Ω，120 Ω 远不是短路。`]}),`
`,(0,r.jsx)(i.h2,{children:`RS-485`}),`
`,(0,r.jsxs)(i.p,{children:[(0,r.jsx)(i.strong,{children:`RS-485`}),` 本身只规定电气特性：差分电平、驱动能力、能挂多少节点，不管帧格式。最常见的用法是把串口原样搬上去，帧还是 UART 那一套，由收发器芯片（MAX485）把 TX、RX 变成一对差分线 A、B。`]}),`
`,(0,r.jsxs)(i.ul,{children:[`
`,(0,r.jsxs)(i.li,{children:[(0,r.jsx)(i.strong,{children:`半双工`}),`：最常见的两线接法，收和发共用这一对线（也有收发各用一对的四线全双工），同一时刻只能有一个节点发。单片机要多用一个引脚控制收发方向。`]}),`
`,(0,r.jsxs)(i.li,{children:[(0,r.jsx)(i.strong,{children:`多点`}),`：一条总线上可以挂几十个节点，靠协议里的地址区分。`]}),`
`,(0,r.jsxs)(i.li,{children:[`工业仪表上最常见的 `,(0,r.jsx)(i.strong,{children:`Modbus`}),` 协议，多数就跑在 RS-485 上。`]}),`
`]}),`
`,(0,r.jsx)(i.h2,{children:`CAN`}),`
`,(0,r.jsxs)(i.p,{children:[(0,r.jsx)(i.strong,{children:`CAN`}),` 是汽车里的总线，工业设备上也很多。它同样是一对差分线（CAN_H、CAN_L），但多了一套规则：`]}),`
`,(0,r.jsxs)(i.ul,{children:[`
`,(0,r.jsxs)(i.li,{children:[(0,r.jsx)(i.strong,{children:`显性和隐性`}),`。显性（逻辑 0）时两线之间约有 2 V 压差；隐性（逻辑 1）时没人驱动，压差接近 0。只要有一个节点发显性，总线就是显性，和开漏的道理一样。`]}),`
`,(0,r.jsxs)(i.li,{children:[(0,r.jsx)(i.strong,{children:`仲裁`}),`。任何节点都可以主动发。两个节点同时开口时，各自边发边听：谁发了隐性却听到显性，就立刻停下。标识符数值小的报文胜出，而且不会被破坏。`]}),`
`,(0,r.jsx)(i.li,{children:`帧里自带校验和应答，出错自动重发。`}),`
`]}),`
`,(0,r.jsxs)(i.p,{children:[`单片机里一般只有 CAN 控制器，还要外接`,(0,r.jsx)(i.strong,{children:`收发器`}),`芯片：TJA1050（5 V）或 SN65HVD230（3.3 V）。`]}),`
`,(0,r.jsx)(i.h2,{children:`USB`}),`
`,(0,r.jsxs)(i.p,{children:[(0,r.jsx)(i.strong,{children:`USB`}),` 也用一对差分线（D+、D−），速率高得多，协议也复杂得多。它是严格的主从结构：电脑是主机，设备只在被问到时回答。做产品时，要么用单片机自带的 USB 外设加现成的协议栈，要么用 CH340 把它转成串口。`]}),`
`,(0,r.jsx)(c,{title:`Type-C 口别忘了两只 5.1 kΩ`,children:(0,r.jsx)(i.p,{children:`用 Type-C 口取电的设备，CC1 和 CC2 两个引脚要各接一只 5.1 kΩ 电阻到地。漏了它们，用两头都是 Type-C 的线接充电器时，充电器不会输出 5 V。`})}),`
`,(0,r.jsxs)(i.p,{children:[`还有两个常见的名字。`,(0,r.jsx)(i.strong,{children:`1-Wire`}),` 只用一根数据线（开漏加上拉），DS18B20 温度传感器用的就是它。`,(0,r.jsx)(i.strong,{children:`I²S`}),` 是传数字音频的接口，和 I²C 只是名字像。`]}),`
`,(0,r.jsx)(i.h2,{children:`怎么选接口`}),`
`,(0,r.jsx)(i.p,{children:`下表是典型值，只看量级。速率和距离此消彼长，具体上限取决于线材和收发器。`}),`
`,(0,r.jsxs)(i.table,{children:[(0,r.jsx)(i.thead,{children:(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.th,{children:`接口`}),(0,r.jsx)(i.th,{children:`信号线`}),(0,r.jsx)(i.th,{children:`速率量级`}),(0,r.jsx)(i.th,{children:`距离量级`}),(0,r.jsx)(i.th,{children:`拓扑`}),(0,r.jsx)(i.th,{children:`典型用途`})]})}),(0,r.jsxs)(i.tbody,{children:[(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`UART`}),(0,r.jsx)(i.td,{children:`2`}),(0,r.jsx)(i.td,{children:`10 k–1 Mbit/s`}),(0,r.jsx)(i.td,{children:`板内到几米`}),(0,r.jsx)(i.td,{children:`点对点`}),(0,r.jsx)(i.td,{children:`调试打印、GPS、蓝牙模块`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`I²C`}),(0,r.jsx)(i.td,{children:`2`}),(0,r.jsx)(i.td,{children:`100 k–400 kbit/s`}),(0,r.jsx)(i.td,{children:`板内`}),(0,r.jsx)(i.td,{children:`一主多从，按地址`}),(0,r.jsx)(i.td,{children:`传感器、EEPROM、小屏`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`SPI`}),(0,r.jsx)(i.td,{children:`3 + 片选`}),(0,r.jsx)(i.td,{children:`1–50 Mbit/s`}),(0,r.jsx)(i.td,{children:`板内`}),(0,r.jsx)(i.td,{children:`一主多从，按片选`}),(0,r.jsx)(i.td,{children:`Flash、SD 卡、屏幕`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`CAN`}),(0,r.jsx)(i.td,{children:`1 对差分线`}),(0,r.jsx)(i.td,{children:`100 k–1 Mbit/s`}),(0,r.jsx)(i.td,{children:`几十到几百米`}),(0,r.jsx)(i.td,{children:`多主总线`}),(0,r.jsx)(i.td,{children:`汽车、工业设备`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`RS-485`}),(0,r.jsx)(i.td,{children:`1 对差分线`}),(0,r.jsx)(i.td,{children:`10 k–10 Mbit/s`}),(0,r.jsx)(i.td,{children:`最长约 1 km`}),(0,r.jsx)(i.td,{children:`多点总线，半双工`}),(0,r.jsx)(i.td,{children:`工业仪表、Modbus`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`USB 2.0`}),(0,r.jsx)(i.td,{children:`1 对差分线`}),(0,r.jsx)(i.td,{children:`1.5–480 Mbit/s`}),(0,r.jsx)(i.td,{children:`几米`}),(0,r.jsx)(i.td,{children:`一主多从`}),(0,r.jsx)(i.td,{children:`接电脑、各种外设`})]}),(0,r.jsxs)(i.tr,{children:[(0,r.jsx)(i.td,{children:`1-Wire`}),(0,r.jsx)(i.td,{children:`1`}),(0,r.jsx)(i.td,{children:`约 16 kbit/s`}),(0,r.jsx)(i.td,{children:`几米到几十米`}),(0,r.jsx)(i.td,{children:`一主多从`}),(0,r.jsx)(i.td,{children:`DS18B20`})]})]})]}),`
`,(0,r.jsx)(a,{question:`车间里要把 20 台仪表连到 300 m 外的控制柜，对速率要求不高。选哪种接口？`,options:[`RS-485`,`I²C`,`SPI`],answer:0,explain:`I²C 和 SPI 是板内接口，走不了几百米。RS-485 用差分信号，能挂多个节点，几百米正是它的本行。`,hints:[``,`I²C 是板内接口，线一长总线电容就大，上升沿拖得太慢，走不了几百米。`,`SPI 是速率高的单端接口，一般只在板内或十几厘米的排线里用。`]}),`
`,(0,r.jsx)(i.h2,{children:`小结`}),`
`,(0,r.jsxs)(i.ul,{children:[`
`,(0,r.jsx)(i.li,{children:`差分信号用两根线传相反的电压，接收端只看差值，共模干扰和地电位差只要在收发器允许的共模范围内就被抵消；配双绞线使用。`}),`
`,(0,r.jsx)(i.li,{children:`长线两端各并一只 120 Ω 终端电阻，防止信号反射。`}),`
`,(0,r.jsx)(i.li,{children:`RS-485：常用来跑差分版的串口，两线半双工、多点，常跑 Modbus，收发器如 MAX485。`}),`
`,(0,r.jsx)(i.li,{children:`CAN：显性覆盖隐性，靠仲裁让多个节点共用总线，需要收发器如 TJA1050、SN65HVD230。`}),`
`,(0,r.jsx)(i.li,{children:`USB 是主从结构的高速差分总线；Type-C 取电要在 CC 引脚上接 5.1 kΩ 下拉电阻。`}),`
`]})]})}function a(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,r.jsx)(n,{...e,children:(0,r.jsx)(i,{...e})}):i(e)}function o(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{a as default};