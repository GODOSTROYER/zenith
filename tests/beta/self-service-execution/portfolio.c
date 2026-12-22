/* Deliberately tiny, public test site. Fixed responses, no file or credential access.
 * It only binds loopback during host QA; normal mode is designed for a private container. */
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
#ifndef PORTFOLIO_RELEASE
#define PORTFOLIO_RELEASE "A"
#endif
static int writeall(int fd,const char *b,size_t n){while(n){ssize_t v=write(fd,b,n);if(v<0&&errno==EINTR)continue;if(v<=0)return 0;b+=v;n-=v;}return 1;}
int main(int argc,char **argv){
 struct sockaddr_in a={0};a.sin_family=AF_INET;a.sin_port=htons(8080);a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
 if(argc==2&&strcmp(argv[1],"http://127.0.0.1:8080/healthz")==0){
  int c=socket(AF_INET,SOCK_STREAM,0);char reply[20]={0};if(c<0||connect(c,(struct sockaddr*)&a,sizeof(a)))return 1;
  const char *q="GET /healthz HTTP/1.0\r\n\r\n";if(!writeall(c,q,strlen(q)))return 1;
  ssize_t n=read(c,reply,sizeof(reply)-1);close(c);return n>=12&&strncmp(reply,"HTTP/1.1 200",12)==0?0:1;
 }
 int test=argc==2&&strcmp(argv[1],"--fixture-loopback")==0;if(argc!=1&&!test)return 2;
 a.sin_addr.s_addr=htonl(test?INADDR_LOOPBACK:INADDR_ANY);if(test)a.sin_port=0;
 int fd=socket(AF_INET,SOCK_STREAM,0);socklen_t z=sizeof(a);
 if(fd<0||bind(fd,(struct sockaddr*)&a,z)||listen(fd,8)||getsockname(fd,(struct sockaddr*)&a,&z))return 1;
 if(test){printf("127.0.0.1:%d\n",ntohs(a.sin_port));fflush(stdout);}
 signal(SIGPIPE,SIG_IGN);
 for(;;){char b[512]={0},h[192];int c=accept(fd,NULL,NULL);if(c<0){if(errno==EINTR)continue;return 1;}
  struct timeval timeout={3,0};setsockopt(c,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));setsockopt(c,SOL_SOCKET,SO_SNDTIMEO,&timeout,sizeof(timeout));
  if(read(c,b,sizeof(b)-1)>0){int health=strncmp(b,"GET /healthz ",13)==0,home=strncmp(b,"GET / ",6)==0;
   const char *body=health?"ok\n":home?"<!doctype html><title>Portfolio</title><h1>Portfolio</h1><p>Release " PORTFOLIO_RELEASE "</p>\n":"Not found\n";
   int n=snprintf(h,sizeof(h),"HTTP/1.1 %s\r\nContent-Type: %s\r\nConnection: close\r\nContent-Length: %zu\r\n\r\n",health||home?"200 OK":"404 Not Found",home?"text/html":"text/plain",strlen(body));
   if(n>0&&(size_t)n<sizeof(h)&&writeall(c,h,(size_t)n))writeall(c,body,strlen(body));
  }
  close(c);
 }
}
