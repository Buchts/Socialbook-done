declare module 'amqplib' {
  export type Channel = any;
  export type Connection = any;
  export type ConsumeMessage = {
    content: Buffer;
    fields: { routingKey: string; redelivered?: boolean };
    properties: { messageId?: string };
  };

  const amqplib: any;
  export = amqplib;
}
